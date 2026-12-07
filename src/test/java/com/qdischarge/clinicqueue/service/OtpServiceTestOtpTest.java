package com.qdischarge.clinicqueue.service;

import com.qdischarge.clinicqueue.config.AppProperties;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.web.client.RestTemplate;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/** The fixed test OTP (123456) must only work for designated test numbers, never for real users. */
class OtpServiceTestOtpTest {

    private AppProperties props;
    private NamedParameterJdbcTemplate jdbc;
    private OtpService service;

    @BeforeEach
    void setUp() {
        props = new AppProperties();
        props.setDemoMode(true);
        jdbc = mock(NamedParameterJdbcTemplate.class);
        // No pending local OTP rows for anyone.
        when(jdbc.queryForObject(anyString(), anyMap(), eq(Integer.class))).thenReturn(0);
        when(jdbc.queryForList(anyString(), anyMap())).thenReturn(List.<Map<String, Object>>of());
        service = new OtpService(props, jdbc, mock(PasswordEncoder.class), mock(RestTemplate.class), null);
    }

    @Test
    void testOtpAcceptedForTestAshaAndPatientNumbers() {
        assertTrue(service.verifyOtp("9876543210", "123456").success()); // ASHA Sunita Devi
        assertTrue(service.verifyOtp("+919100000099", "123456").success()); // demo patient
    }

    @Test
    void testOtpRejectedForRealNumbers() {
        assertFalse(service.isTestPhone("9812345678"));
        assertFalse(service.verifyOtp("9812345678", "123456").success());
    }

    @Test
    void testOtpDisabledWhenDemoModeOff() {
        props.setDemoMode(false);
        assertFalse(service.isTestPhone("9876543210"));
        assertFalse(service.verifyOtp("9876543210", "123456").success());
    }
}
