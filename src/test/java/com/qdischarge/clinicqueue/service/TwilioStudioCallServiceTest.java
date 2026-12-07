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
        assertTrue(callUrl.startsWith("https://twimlets.com/echo?Twiml="), "Unexpected Url: " + callUrl);
        assertTrue(callUrl.contains("BC-REQ-15"), "Unexpected Url: " + callUrl);
        assertTrue(callUrl.contains("Ramesh"), "Unexpected Url: " + callUrl);
        assertNull(body.getFirst("Twiml"));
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
        String callUrl = body.getFirst("Url");
        assertNotNull(callUrl);
        assertTrue(callUrl.contains("Your+turn+has+arrived"), "Unexpected Url: " + callUrl);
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
        String callUrl = body.getFirst("Url");
        assertNotNull(callUrl);
        assertTrue(callUrl.contains("Counter+2"), "Unexpected Url: " + callUrl);
    }

    @Test
    @SuppressWarnings("unchecked")
    void triggerHeadToHospitalCallUsesHindiVoiceLanguageTag() {
        service.triggerHeadToHospitalCall("9324527833", "Sunita", "AF-GM03", "General Medicine", "City Care", 12, Lang.HI);

        ArgumentCaptor<HttpEntity<MultiValueMap<String, String>>> entityCaptor = ArgumentCaptor.forClass(HttpEntity.class);
        verify(restTemplate).postForEntity(contains("/Accounts/TEST_TWILIO_ACCOUNT_SID/Calls.json"),
                entityCaptor.capture(), eq(Map.class));

        MultiValueMap<String, String> body = entityCaptor.getValue().getBody();
        assertNotNull(body);
        String callUrl = body.getFirst("Url");
        assertNotNull(callUrl);
        assertTrue(callUrl.contains("hi-IN"), "Unexpected Url: " + callUrl);
        assertTrue(callUrl.contains("GM03"), "Unexpected Url: " + callUrl);
    }

    @Test
    @SuppressWarnings("unchecked")
    void retriesWithConfiguredFallbackCallerOnTrial573003Error() {
        props.setTwilioCallerNumber("+17372508034,+17372212163");
        when(restTemplate.postForEntity(anyString(), any(), eq(Map.class)))
                .thenThrow(new org.springframework.web.client.HttpClientErrorException(
                        org.springframework.http.HttpStatus.FORBIDDEN,
                        "Forbidden",
                        "{\"code\":573003,\"message\":\"The 'from' number isn't assigned to this verified voice recipient.\"}".getBytes(),
                        null))
                .thenReturn(ResponseEntity.ok(Map.of("sid", "CAfallback123", "status", "queued")));

        service.triggerTurnArrivedCall("8850934544", "Krishana", "AF-GM05", "General Medicine", "City Care", 5, Lang.EN);

        ArgumentCaptor<HttpEntity<MultiValueMap<String, String>>> entityCaptor = ArgumentCaptor.forClass(HttpEntity.class);
        verify(restTemplate, times(2)).postForEntity(
                contains("/Accounts/TEST_TWILIO_ACCOUNT_SID/Calls.json"), entityCaptor.capture(), eq(Map.class));
        assertEquals("+17372508034", entityCaptor.getAllValues().get(0).getBody().getFirst("From"));
        assertEquals("+17372212163", entityCaptor.getAllValues().get(1).getBody().getFirst("From"));
        assertEquals("+918850934544", entityCaptor.getAllValues().get(1).getBody().getFirst("To"));
    }
}
