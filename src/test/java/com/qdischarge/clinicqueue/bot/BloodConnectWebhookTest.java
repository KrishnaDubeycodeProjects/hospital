package com.qdischarge.clinicqueue.bot;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.qdischarge.clinicqueue.config.AppProperties;
import com.qdischarge.clinicqueue.controller.WebhookController;
import com.qdischarge.clinicqueue.dto.WaButton;
import com.qdischarge.clinicqueue.geo.GeoDistanceService;
import com.qdischarge.clinicqueue.security.JwtService;
import com.qdischarge.clinicqueue.service.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;

import java.util.List;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class BloodConnectWebhookTest {

    private WhatsAppService whatsAppService;
    private WaSessionService waSessionService;
    private FamilyUnitService familyUnitService;
    private BloodConnectService bloodConnectService;
    private EkaCareBloodBankService ekaCareBloodBankService;
    private WebhookController webhookController;
    private ObjectMapper objectMapper;

    @BeforeEach
    void setUp() {
        var queueManagerService = mock(QueueManagerService.class);
        var hospitalService = mock(HospitalService.class);
        var geoDistanceService = mock(GeoDistanceService.class);
        whatsAppService = mock(WhatsAppService.class);
        var appProperties = new AppProperties();
        appProperties.setClinicName("AarogyaFlow");
        appProperties.setFrontendUrl("https://frontend-nu-blond-1ea9x4z95l.vercel.app");
        waSessionService = mock(WaSessionService.class);
        var botMessages = new BotMessages();
        var accessService = mock(AccessService.class);
        familyUnitService = mock(FamilyUnitService.class);
        var jwtService = mock(JwtService.class);
        when(jwtService.generatePatientToken(anyString())).thenReturn("mock-patient-jwt");
        var patientDocumentService = mock(PatientDocumentService.class);
        var webhookDeduplicationService = mock(WebhookDeduplicationService.class);
        when(webhookDeduplicationService.isDuplicate(anyString())).thenReturn(false);
        var testEnvironmentService = mock(TestEnvironmentService.class);
        bloodConnectService = mock(BloodConnectService.class);
        ekaCareBloodBankService = mock(EkaCareBloodBankService.class);
        objectMapper = new ObjectMapper();

        webhookController = new WebhookController(
                queueManagerService, hospitalService, geoDistanceService,
                whatsAppService, appProperties, waSessionService, botMessages,
                accessService, familyUnitService, jwtService, patientDocumentService,
                webhookDeduplicationService, testEnvironmentService,
                bloodConnectService, ekaCareBloodBankService
        );
    }

    private ObjectNode textWebhook(String phone, String text) {
        ObjectNode root = objectMapper.createObjectNode();
        root.put("object", "whatsapp_business_account");
        var value = root.putArray("entry").addObject().putArray("changes").addObject().putObject("value");
        value.putArray("contacts").addObject().putObject("profile").put("name", "Sunita");
        var msg = value.putArray("messages").addObject();
        msg.put("from", phone.replace("+", ""));
        msg.put("type", "text");
        msg.putObject("text").put("body", text);
        return root;
    }

    private ObjectNode buttonWebhook(String phone, String buttonId, String title) {
        ObjectNode root = objectMapper.createObjectNode();
        root.put("object", "whatsapp_business_account");
        var value = root.putArray("entry").addObject().putArray("changes").addObject().putObject("value");
        value.putArray("contacts").addObject().putObject("profile").put("name", "Sunita");
        var msg = value.putArray("messages").addObject();
        msg.put("from", phone.replace("+", ""));
        msg.put("type", "interactive");
        var interactive = msg.putObject("interactive");
        interactive.put("type", "button_reply");
        var br = interactive.putObject("button_reply");
        br.put("id", buttonId);
        br.put("title", title);
        return root;
    }

    private ObjectNode locationWebhook(String phone, double lat, double lon) {
        ObjectNode root = objectMapper.createObjectNode();
        root.put("object", "whatsapp_business_account");
        var value = root.putArray("entry").addObject().putArray("changes").addObject().putObject("value");
        value.putArray("contacts").addObject().putObject("profile").put("name", "Sunita");
        var msg = value.putArray("messages").addObject();
        msg.put("from", phone.replace("+", ""));
        msg.put("type", "location");
        var loc = msg.putObject("location");
        loc.put("latitude", lat);
        loc.put("longitude", lon);
        return root;
    }

    @Test
    void donorAcceptsRequestViaPlainTextEvenWithoutExistingBotSession() {
        when(waSessionService.get("+919111111111")).thenReturn(null);
        when(bloodConnectService.findLatestPendingRequestIdForDonor("+919111111111")).thenReturn(21L);

        ResponseEntity<String> res = webhookController.receive(textWebhook("+919111111111", "I accept"));

        assertEquals(200, res.getStatusCode().value());
        verify(bloodConnectService).respondToRequest("+919111111111", 21L, "ACCEPTED", true);
    }

    @Test
    void unregisteredUserCanOpenBloodConnectSearchAndNotifyNearest() {
        String phone = "+919222222222";
        when(familyUnitService.listMembersByCleanPhone(phone)).thenReturn(List.of());
        AtomicReference<String> stage = new AtomicReference<>("ready");
        AtomicReference<String> bloodCtx = new AtomicReference<>(null);
        when(waSessionService.get(phone)).thenAnswer(inv ->
                new WaSessionService.WaSession(phone, Lang.EN, stage.get(), null));
        doAnswer(inv -> { stage.set(inv.getArgument(1)); return null; }).when(waSessionService).setStage(eq(phone), anyString());
        doAnswer(inv -> { bloodCtx.set(inv.getArgument(1)); return null; }).when(waSessionService).setBloodContext(eq(phone), anyString());
        when(waSessionService.getBloodContext(phone)).thenAnswer(inv -> bloodCtx.get());
        when(bloodConnectService.getAccountPrefill(phone)).thenReturn(
                new BloodConnectService.AccountPrefill(false, phone, "Anita", "Mumbai", 19.076, 72.877, null));
        when(bloodConnectService.findNearbyDonors(phone, "O+", 19.076, 72.877, 25.0))
                .thenReturn(List.of(new BloodConnectService.DonorMatch(
                        7L, "BC-DON-7", "O+", 1.4, "SELF_REPORTED", "2026-12-08T00:00:00Z", "Ramesh", "Thane")));
        when(ekaCareBloodBankService.startLocationSearch("O+", "Whole Blood", 19.076, 72.877, 25.0))
                .thenReturn(new EkaCareBloodBankService.UhiSearchResult("NOT_CONFIGURED", null, null, null, null));
        when(bloodConnectService.searchAndNotifyNearest(
                eq(phone), eq("O+"), eq("Whole Blood"), eq(19.076), eq(72.877), eq(25.0),
                eq(3), eq(true), eq("Anita"), anyString(), eq("URGENT"), anyString()))
                .thenReturn(List.of(new BloodConnectService.NotifySummary(
                        33L, "BC-REQ-33", 7L, "BC-DON-7", "Ramesh", "Thane", 1.4, true, "PENDING")));

        webhookController.receive(textWebhook(phone, "blood"));
        verify(whatsAppService).sendButtonsMessage(eq(phone), eq("🩸 BLOOD CONNECT"), anyString(), anyList(), anyString());

        webhookController.receive(buttonWebhook(phone, "btn_bc_search_start", "🔍 Search Blood"));
        assertEquals("bc_choose_group", stage.get());

        webhookController.receive(buttonWebhook(phone, "bc_grp_O+", "🩸 O+"));
        assertEquals("bc_search_component", stage.get());

        webhookController.receive(buttonWebhook(phone, "bc_comp_Whole Blood", "🩸 Whole Blood"));
        assertEquals("bc_search_location", stage.get());

        webhookController.receive(locationWebhook(phone, 19.076, 72.877));
        assertEquals("bc_search_results", stage.get());

        webhookController.receive(buttonWebhook(phone, "btn_bc_notify_nearest", "🚨 Notify Nearest"));
        verify(bloodConnectService).searchAndNotifyNearest(
                eq(phone), eq("O+"), eq("Whole Blood"), eq(19.076), eq(72.877), eq(25.0),
                eq(3), eq(true), eq("Anita"), anyString(), eq("URGENT"), anyString());
        verify(whatsAppService).sendWhatsAppMessage(eq(phone), contains("BC-REQ-33"));
    }
}
