package com.qdischarge.clinicqueue.service;

import com.qdischarge.clinicqueue.bot.Lang;
import com.qdischarge.clinicqueue.bot.WaSessionService;
import com.qdischarge.clinicqueue.config.AppProperties;
import com.qdischarge.clinicqueue.dto.FamilyUnitDto;
import com.qdischarge.clinicqueue.dto.WaButton;
import com.qdischarge.clinicqueue.security.JwtService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.web.server.ResponseStatusException;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class BloodConnectServiceTest {

    private JdbcTemplate jdbc;
    private WhatsAppService whatsAppService;
    private AppProperties appProperties;
    private JwtService jwtService;
    private FamilyUnitService familyUnitService;
    private TwilioStudioCallService twilioStudioCallService;
    private WaSessionService waSessionService;
    private BloodConnectService service;

    @BeforeEach
    void setUp() {
        jdbc = mock(JdbcTemplate.class);
        whatsAppService = mock(WhatsAppService.class);
        appProperties = new AppProperties();
        appProperties.setClinicName("AarogyaFlow");
        appProperties.setFrontendUrl("https://frontend-nu-blond-1ea9x4z95l.vercel.app");
        jwtService = mock(JwtService.class);
        when(jwtService.generatePatientToken(anyString())).thenAnswer(inv -> "jwt-" + inv.getArgument(0));
        familyUnitService = mock(FamilyUnitService.class);
        twilioStudioCallService = mock(TwilioStudioCallService.class);
        waSessionService = mock(WaSessionService.class);
        service = new BloodConnectService(
                jdbc, whatsAppService, appProperties, jwtService, familyUnitService,
                twilioStudioCallService, waSessionService);
    }

    @Test
    @SuppressWarnings("unchecked")
    void registerAssignsDonorCodeAndResolvesAccountName() {
        when(familyUnitService.getFamilyUnit("+919876543210"))
                .thenReturn(FamilyUnitDto.builder().headName("Sunita Devi").build());
        when(jdbc.queryForObject(contains("INSERT INTO blood_donors"), eq(Long.class), any(Object[].class)))
                .thenReturn(42L);

        var expectedProfile = new BloodConnectService.DonorProfile(
                42L, "BC-DON-42", "O+", "AVAILABLE", "SELF_REPORTED",
                "2026-12-08T00:00:00Z", "Sunita Devi", "Mumbai", 19.218, 72.978, "WEB"
        );
        when(jdbc.query(contains("FROM blood_donors"), any(RowMapper.class), eq("+919876543210")))
                .thenReturn(List.of(expectedProfile));

        var result = service.register("9876543210", "o+", 19.21834, 72.97812, null, "Mumbai", "WEB");

        assertNotNull(result);
        assertEquals("BC-DON-42", result.donorCode());
        assertEquals("Sunita Devi", result.donorName());
        verify(jdbc).update(contains("SET donor_code = COALESCE"), eq("BC-DON-42"), eq(42L));
    }

    @Test
    @SuppressWarnings("unchecked")
    void createAndDispatchRequestSendsWhatsAppWithHyperlinkAndAcceptButton() {
        when(jdbc.queryForList(contains("FROM blood_donors"), eq(7L))).thenReturn(List.of(Map.of(
                "id", 7L,
                "phone", "+919111111111",
                "blood_group", "O+",
                "donor_code", "BC-DON-7",
                "donor_name", "Ramesh",
                "city", "Thane",
                "latitude", 19.218,
                "longitude", 72.978
        )));
        when(jdbc.queryForList(contains("FROM blood_donor_contact_requests"), eq(7L), eq("+919222222222")))
                .thenReturn(List.of());
        when(jdbc.queryForObject(contains("INSERT INTO blood_donor_contact_requests"), eq(Long.class), any(Object[].class)))
                .thenReturn(15L);

        var summary = service.createAndDispatchRequest(
                "9222222222", 7L, "Platelets", true,
                "Anita", "City Civil Hospital", 19.220, 72.980,
                "URGENT", "Need 2 units before 6 PM", null, false
        );

        assertEquals(15L, summary.requestId());
        assertEquals("BC-REQ-15", summary.requestCode());
        assertTrue(summary.whatsappDispatched());

        ArgumentCaptor<String> bodyCaptor = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<List<WaButton>> btnCaptor = ArgumentCaptor.forClass(List.class);
        verify(whatsAppService).sendButtonsMessage(
                eq("+919111111111"),
                contains("BC-REQ-15"),
                bodyCaptor.capture(),
                btnCaptor.capture(),
                eq("AarogyaFlow")
        );

        String body = bodyCaptor.getValue();
        assertTrue(body.contains("https://frontend-nu-blond-1ea9x4z95l.vercel.app/blood-connect?token="));
        assertTrue(body.contains("requestId=15"));
        assertTrue(body.contains("Need 2 units before 6 PM"));
        assertTrue(btnCaptor.getValue().stream().anyMatch(b -> "blood_accept_15".equals(b.id())));
        assertTrue(btnCaptor.getValue().stream().anyMatch(b -> "blood_decline_15".equals(b.id())));
    }

    @Test
    void respondToRequestAcceptedSendsBilateralWhatsAppHandoffWithNumbersAndLinks() {
        when(jdbc.update(contains("UPDATE blood_donor_contact_requests r"), eq("ACCEPTED"), eq(true), eq("+919111111111"), eq(15L)))
                .thenReturn(1);
        when(jdbc.queryForList(contains("FROM blood_donor_contact_requests r"), eq(15L))).thenReturn(List.of(Map.ofEntries(
                Map.entry("id", 15L),
                Map.entry("request_code", "BC-REQ-15"),
                Map.entry("donor_id", 7L),
                Map.entry("requester_phone", "+919222222222"),
                Map.entry("blood_component", "Whole Blood"),
                Map.entry("share_requester_contact", true),
                Map.entry("share_contact", true),
                Map.entry("requester_name", "Anita"),
                Map.entry("patient_location", "Ward 4, District Hospital"),
                Map.entry("donor_code", "BC-DON-7"),
                Map.entry("donor_phone", "+919111111111"),
                Map.entry("blood_group", "B+"),
                Map.entry("donor_name", "Ramesh"),
                Map.entry("donor_city", "Thane")
        )));

        var handoff = service.respondToRequest("9111111111", 15L, "ACCEPTED", true);

        assertEquals("ACCEPTED", handoff.status());
        assertEquals("BC-REQ-15", handoff.requestCode());
        assertEquals("BC-DON-7", handoff.donorCode());
        assertEquals("https://wa.me/919111111111", handoff.donorWhatsappUrl());
        assertEquals("https://wa.me/919222222222", handoff.requesterWhatsappUrl());

        verify(whatsAppService).sendWhatsAppMessage(eq("+919222222222"), argThat(msg ->
                msg.contains("BC-REQ-15") && msg.contains("BC-DON-7")
                        && msg.contains("+919111111111") && msg.contains("https://wa.me/919111111111")));
        verify(whatsAppService).sendWhatsAppMessage(eq("+919111111111"), argThat(msg ->
                msg.contains("BC-REQ-15") && msg.contains("+919222222222")
                        && msg.contains("https://wa.me/919222222222")));
        verify(twilioStudioCallService).triggerBloodDonorAcceptedCall(
                eq("+919222222222"),
                eq("Anita"),
                eq("Ramesh"),
                eq("B+"),
                eq("Whole Blood"),
                eq("BC-REQ-15"),
                eq(true),
                eq("Ward 4, District Hospital"),
                eq(Lang.EN));
    }

    @Test
    void respondToRequestDeclinedDoesNotTriggerTwilioCall() {
        when(jdbc.update(contains("UPDATE blood_donor_contact_requests r"), eq("DECLINED"), eq(false), eq("+919111111111"), eq(15L)))
                .thenReturn(1);
        when(jdbc.queryForList(contains("FROM blood_donor_contact_requests r"), eq(15L))).thenReturn(List.of(Map.ofEntries(
                Map.entry("id", 15L),
                Map.entry("request_code", "BC-REQ-15"),
                Map.entry("donor_id", 7L),
                Map.entry("requester_phone", "+919222222222"),
                Map.entry("blood_component", "Whole Blood"),
                Map.entry("share_requester_contact", true),
                Map.entry("share_contact", false),
                Map.entry("requester_name", "Anita"),
                Map.entry("patient_location", "Ward 4, District Hospital"),
                Map.entry("donor_code", "BC-DON-7"),
                Map.entry("donor_phone", "+919111111111"),
                Map.entry("blood_group", "B+"),
                Map.entry("donor_name", "Ramesh"),
                Map.entry("donor_city", "Thane")
        )));

        var handoff = service.respondToRequest("9111111111", 15L, "DECLINED", false);

        assertEquals("DECLINED", handoff.status());
        verifyNoInteractions(twilioStudioCallService);
    }

    @Test
    void getRequestDetailForbidsThirdPartyCallers() {
        when(jdbc.queryForList(contains("FROM blood_donor_contact_requests r"), eq(15L))).thenReturn(List.of(Map.of(
                "id", 15L,
                "donor_id", 7L,
                "requester_phone", "+919222222222",
                "donor_phone", "+919111111111",
                "blood_group", "O+",
                "blood_component", "Whole Blood",
                "status", "PENDING",
                "share_contact", false,
                "share_requester_contact", false,
                "created_at", Timestamp.from(Instant.now())
        )));

        var ex = assertThrows(ResponseStatusException.class,
                () -> service.getRequestDetail("9999999999", 15L));
        assertEquals(HttpStatus.FORBIDDEN, ex.getStatusCode());
    }
}
