package com.qdischarge.clinicqueue.service;

import com.qdischarge.clinicqueue.bot.BotMessages;
import com.qdischarge.clinicqueue.bot.Lang;
import com.qdischarge.clinicqueue.bot.WaSessionService;
import com.qdischarge.clinicqueue.config.AppProperties;
import com.qdischarge.clinicqueue.dto.HospitalDto;
import com.qdischarge.clinicqueue.dto.TokenDto;
import com.qdischarge.clinicqueue.geo.GeoDistanceService;
import com.qdischarge.clinicqueue.geo.MapMyIndiaRoutingService;
import com.qdischarge.clinicqueue.security.JwtService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class QueueTimingCallTest {

    private NamedParameterJdbcTemplate jdbc;
    private AppProperties appProperties;
    private HospitalService hospitalService;
    private TwilioStudioCallService twilioStudioCallService;
    private WaSessionService waSessionService;
    private QueueManagerService queueManagerService;

    @BeforeEach
    void setUp() {
        jdbc = mock(NamedParameterJdbcTemplate.class);
        appProperties = new AppProperties();
        appProperties.setNotifyBufferMinutes(2);
        appProperties.setTwilioCallEnabled(true);

        hospitalService = mock(HospitalService.class);
        when(hospitalService.getById(1)).thenReturn(HospitalDto.builder()
                .id(1)
                .name("City Care Hospital")
                .minServiceMinutes(5)
                .avgServiceMinutes(10)
                .latitude(28.6139)
                .longitude(77.2090)
                .build());

        twilioStudioCallService = mock(TwilioStudioCallService.class);
        waSessionService = mock(WaSessionService.class);

        queueManagerService = new QueueManagerService(
                jdbc, appProperties, hospitalService, mock(HospitalDepartmentService.class),
                mock(GeoDistanceService.class), mock(OtpService.class), mock(MapMyIndiaRoutingService.class),
                twilioStudioCallService, new BotMessages(), waSessionService, mock(WhatsAppService.class),
                mock(JwtService.class), mock(FamilyUnitService.class));
    }

    @Test
    @SuppressWarnings("unchecked")
    void confirmBooking_skipsDuplicateBookingCallWhenAlreadyNotifiedReady() {
        TokenDto draft = TokenDto.builder()
                .id(701).phone("+919876500071").name("Amit")
                .hospitalId(1).category("General Medicine").status("draft").build();
        TokenDto notifiedWaiting = TokenDto.builder()
                .id(701).phone("+919876500071").name("Amit").tokenCode("AF-GM01").dailyNumber(1)
                .hospitalId(1).category("General Medicine").status("waiting")
                .notifiedReadyAt(LocalDateTime.now())
                .build();

        when(jdbc.query(contains("SELECT * FROM tokens WHERE id = :id"), anyMap(), any(RowMapper.class)))
                .thenReturn(List.of(draft), List.of(notifiedWaiting));
        when(jdbc.queryForObject(contains("COALESCE(MAX(daily_number), 0) + 1"), anyMap(), eq(Integer.class)))
                .thenReturn(1);
        when(jdbc.queryForObject(contains("SELECT COUNT(*) FROM tokens"), anyMap(), eq(Integer.class)))
                .thenReturn(0);

        TokenDto result = queueManagerService.confirmBooking(701);

        assertNotNull(result);
        verify(twilioStudioCallService, never()).triggerBookingConfirmationCall(
                anyString(), any(), anyString(), anyString(), anyString(), anyInt(), any());
    }

    @Test
    @SuppressWarnings("unchecked")
    void confirmBooking_placesBookingCallOnceWhenNotYetNotifiedReady() {
        TokenDto draft = TokenDto.builder()
                .id(702).phone("+919876500072").name("Neha")
                .hospitalId(1).category("General Medicine").status("draft").build();
        TokenDto waitingFar = TokenDto.builder()
                .id(702).phone("+919876500072").name("Neha").tokenCode("AF-GM04").dailyNumber(4)
                .hospitalId(1).category("General Medicine").status("waiting")
                .queuePosition(4)
                .notifiedReadyAt(null)
                .build();

        when(jdbc.query(contains("SELECT * FROM tokens WHERE id = :id"), anyMap(), any(RowMapper.class)))
                .thenReturn(List.of(draft), List.of(waitingFar));
        when(jdbc.queryForObject(contains("COALESCE(MAX(daily_number), 0) + 1"), anyMap(), eq(Integer.class)))
                .thenReturn(4);
        when(jdbc.queryForObject(contains("SELECT COUNT(*) FROM tokens"), anyMap(), eq(Integer.class)))
                .thenReturn(3);

        TokenDto result = queueManagerService.confirmBooking(702);

        assertNotNull(result);
        verify(twilioStudioCallService, times(1)).triggerBookingConfirmationCall(
                eq("+919876500072"), eq("Neha"), eq("AF-GM04"), eq("General Medicine"),
                eq("City Care Hospital"), anyInt(), eq(Lang.EN));
    }

    @Test
    @SuppressWarnings("unchecked")
    void runTreatmentTimingTickIfDue_enforcesCooldownBetweenRapidPolls() {
        assertTrue(queueManagerService.runTreatmentTimingTickIfDue());
        assertFalse(queueManagerService.runTreatmentTimingTickIfDue());
        assertFalse(queueManagerService.runTreatmentTimingTickIfDue());
        // runTreatmentTimingTick() executes cleanups/ticks once during the first due call only
        verify(jdbc, times(1)).query(contains("status = 'frozen'"), anyMap(), any(RowMapper.class));
        verify(jdbc, times(1)).queryForList(contains("notified_ready_at IS NULL"), anyMap());
    }
}
