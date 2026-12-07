package com.qdischarge.clinicqueue.service;

import com.qdischarge.clinicqueue.bot.Lang;
import com.qdischarge.clinicqueue.config.AppProperties;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.HttpEntity;
import org.springframework.http.ResponseEntity;
import org.springframework.util.MultiValueMap;
import org.springframework.web.client.RestTemplate;

import java.util.Map;
import java.util.concurrent.Executor;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class TwilioStudioCallServiceTest {

    private AppProperties props;
    private RestTemplate restTemplate;
    private TwilioStudioCallService service;

    @BeforeEach
    void setUp() {
        props = new AppProperties();
        props.setTwilioCallEnabled(true);
        props.setTwilioAccountSid("TEST_TWILIO_ACCOUNT_SID");
        props.setTwilioAuthToken("TEST_TWILIO_AUTH_TOKEN");
        props.setTwilioCallerNumber("+15005550006");

        restTemplate = mock(RestTemplate.class);
        when(restTemplate.postForEntity(anyString(), any(), eq(Map.class)))
                .thenReturn(ResponseEntity.ok(Map.of("sid", "CAtest123")));

        Executor directExecutor = Runnable::run;
        service = new TwilioStudioCallService(props, restTemplate, directExecutor);
    }

    @Test
    @SuppressWarnings("unchecked")
    void triggerBloodDonorAcceptedCallPostsToTwilioCallsApi() {
        service.triggerBloodDonorAcceptedCall(
                "9324527833", "Anita", "Ramesh", "O+", "Whole Blood",
                "BC-REQ-15", true, "City Civil Hospital", Lang.EN);

        ArgumentCaptor<String> urlCaptor = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<HttpEntity<MultiValueMap<String, String>>> entityCaptor = ArgumentCaptor.forClass(HttpEntity.class);
        verify(restTemplate).postForEntity(urlCaptor.capture(), entityCaptor.capture(), eq(Map.class));

        assertEquals("https://api.twilio.com/2010-04-01/Accounts/TEST_TWILIO_ACCOUNT_SID/Calls.json", urlCaptor.getValue());
        MultiValueMap<String, String> body = entityCaptor.getValue().getBody();
        assertNotNull(body);
        assertEquals("+919324527833", body.getFirst("To"));
        assertEquals("+15005550006", body.getFirst("From"));
        String callUrl = body.getFirst("Url");
        assertNotNull(callUrl);
        assertTrue(callUrl.contains("BC-REQ-15"), "Unexpected Url: " + callUrl);
        assertTrue(callUrl.contains("Ramesh"), "Unexpected Url: " + callUrl);
    }

    @Test
    @SuppressWarnings("unchecked")
    void triggerTurnArrivedCallPostsToTwilioCallsApi() {
        service.triggerTurnArrivedCall("9324527833", "Rahul", "AF-DM01", "Dermatology", "City Care", 5, Lang.EN);

        ArgumentCaptor<HttpEntity<MultiValueMap<String, String>>> entityCaptor = ArgumentCaptor.forClass(HttpEntity.class);
        verify(restTemplate).postForEntity(contains("/Accounts/TEST_TWILIO_ACCOUNT_SID/Calls.json"),
                entityCaptor.capture(), eq(Map.class));

        MultiValueMap<String, String> body = entityCaptor.getValue().getBody();
        assertNotNull(body);
        assertEquals("+919324527833", body.getFirst("To"));
        assertEquals("+15005550006", body.getFirst("From"));
        assertTrue(body.getFirst("Url").contains("Your+turn+has+arrived"));
    }

    @Test
    @SuppressWarnings("unchecked")
    void triggerNowServingCallPostsToTwilioCallsApi() {
        service.triggerNowServingCall("+919324527833", "Meera", "AF-CA02", 2, "Cardiology", "City Care", Lang.EN);

        ArgumentCaptor<HttpEntity<MultiValueMap<String, String>>> entityCaptor = ArgumentCaptor.forClass(HttpEntity.class);
        verify(restTemplate).postForEntity(contains("/Accounts/TEST_TWILIO_ACCOUNT_SID/Calls.json"),
                entityCaptor.capture(), eq(Map.class));

        MultiValueMap<String, String> body = entityCaptor.getValue().getBody();
        assertNotNull(body);
        assertEquals("+919324527833", body.getFirst("To"));
        assertEquals("+15005550006", body.getFirst("From"));
        assertTrue(body.getFirst("Url").contains("Counter+2"));
    }
}
