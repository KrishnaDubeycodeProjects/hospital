package com.qdischarge.clinicqueue.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.qdischarge.clinicqueue.config.AppProperties;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;

import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class EkaCareBloodBankServiceTest {

    private AppProperties properties;
    private EkaCareAbdmService ekaCare;
    private ObjectMapper mapper;
    private EkaCareBloodBankService service;

    @BeforeEach
    void setUp() {
        properties = new AppProperties();
        properties.setEkaClientId("test-client");
        properties.setEkaClientSecret("test-secret");
        properties.setEkaBaseUrl("https://api.eka.care");
        ekaCare = mock(EkaCareAbdmService.class);
        mapper = new ObjectMapper();
        service = new EkaCareBloodBankService(properties, ekaCare, mapper);
    }

    @Test
    void skipsGatewayCallWhenCredentialsAreMissing() {
        properties.setEkaClientId("");
        var result = service.startLocationSearch("O+", "Whole Blood", 19.076, 72.877, 10);

        assertEquals("NOT_CONFIGURED", result.status());
        verifyNoInteractions(ekaCare);
    }

    @Test
    void submitsLocationSearchThenReadsCatalogByRequestId() throws Exception {
        JsonNode startBody = mapper.readTree("{\"request_id\":\"req-123\"}");
        JsonNode resultBody = mapper.readTree("""
                {
                  "status": "SUCCESS",
                  "error_code": null,
                  "message": {
                    "catalog": {
                      "providers": [
                        {
                          "id": "bank-1",
                          "descriptor": { "name": "District Blood Centre" }
                        }
                      ]
                    }
                  }
                }
                """);

        when(ekaCare.sendRequest(eq(HttpMethod.POST), eq("/abdm/uhi/v1/blood-bank/search"), any(), isNull()))
                .thenReturn(new EkaCareAbdmService.AbdmResult(true, 202, startBody, null));
        when(ekaCare.sendRequest(eq(HttpMethod.GET), eq("/abdm/uhi/v1/blood-bank/search/req-123"), isNull(), isNull()))
                .thenReturn(new EkaCareAbdmService.AbdmResult(true, 200, resultBody, null));

        var result = service.startLocationSearch("O+", "Whole Blood", 19.076, 72.877, 10);

        assertEquals("SUCCESS", result.status());
        assertEquals("req-123", result.requestId());
        assertNotNull(result.catalog());
        assertEquals("District Blood Centre",
                result.catalog().path("providers").get(0).path("descriptor").path("name").asText());

        verify(ekaCare).sendRequest(eq(HttpMethod.POST), eq("/abdm/uhi/v1/blood-bank/search"), any(), isNull());
        verify(ekaCare).sendRequest(eq(HttpMethod.GET), eq("/abdm/uhi/v1/blood-bank/search/req-123"), isNull(), isNull());
    }

    @Test
    void exposesProcessingStatusWhenResultIsNotReady() throws Exception {
        JsonNode startBody = mapper.readTree("{\"request_id\":\"req-pending\"}");
        when(ekaCare.sendRequest(eq(HttpMethod.POST), eq("/abdm/uhi/v1/blood-bank/search"), any(), isNull()))
                .thenReturn(new EkaCareAbdmService.AbdmResult(true, 202, startBody, null));
        JsonNode pendingBody = mapper.readTree("{\"status\":\"PENDING\"}");
        when(ekaCare.sendRequest(eq(HttpMethod.GET), eq("/abdm/uhi/v1/blood-bank/search/req-pending"), isNull(), isNull()))
                .thenReturn(new EkaCareAbdmService.AbdmResult(true, 200, pendingBody, null));

        var result = service.startLocationSearch("A+", "PRBC", 19.076, 72.877, 5);

        assertEquals("PENDING", result.status());
        assertEquals("req-pending", result.requestId());
        assertNull(result.catalog());
    }

    @Test
    void rejectsMalformedRequestIdsWithoutCallingGateway() {
        var result = service.getSearchResults(" ");

        assertEquals("INVALID_REQUEST", result.status());
        verifyNoInteractions(ekaCare);
    }
}
