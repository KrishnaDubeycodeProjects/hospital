package com.qdischarge.clinicqueue.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.qdischarge.clinicqueue.config.AppProperties;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpMethod;
import org.springframework.stereotype.Service;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;

@Service
@RequiredArgsConstructor
public class EkaCareBloodBankService {

    private static final String SEARCH_PATH = "/abdm/uhi/v1/blood-bank/search";

    private final AppProperties appProperties;
    private final EkaCareAbdmService ekaCare;
    private final ObjectMapper objectMapper;

    public record UhiSearchResult(
            String status,
            String requestId,
            JsonNode catalog,
            String errorCode,
            String message
    ) {}

    public UhiSearchResult startLocationSearch(String bloodGroup, String bloodComponent,
                                                double latitude, double longitude, double radiusKm) {
        if (!isConfigured()) {
            return new UhiSearchResult("NOT_CONFIGURED", null, null, null,
                    "EkaCare credentials are not configured on the server.");
        }

        Map<String, Object> location = Map.of("lat", latitude, "long", longitude);
        Map<String, Object> radius = Map.of("value", radiusKm, "unit", "km");
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("search_type", "location");
        payload.put("blood_group", bloodGroup);
        payload.put("blood_component", bloodComponent);
        payload.put("location", location);
        payload.put("radius", radius);

        EkaCareAbdmService.AbdmResult started = ekaCare.sendRequest(HttpMethod.POST, SEARCH_PATH, payload, null);
        if (!started.success()) {
            return new UhiSearchResult("UNAVAILABLE", null, null, extractErrorCode(started.error()),
                    "EkaCare blood-bank discovery is temporarily unavailable.");
        }

        JsonNode startBody = asJson(started.data());
        String requestId = firstText(startBody, "/request_id", "/requestId", "/data/request_id", "/data/requestId");
        if (requestId == null || requestId.isBlank()) {
            return new UhiSearchResult("PENDING", null, null, null,
                    "The search was submitted, but EkaCare did not return a request ID.");
        }
        return getSearchResults(requestId);
    }

    public UhiSearchResult getSearchResults(String requestId) {
        if (!isConfigured()) {
            return new UhiSearchResult("NOT_CONFIGURED", null, null, null,
                    "EkaCare credentials are not configured on the server.");
        }
        if (requestId == null || requestId.isBlank() || requestId.length() > 160) {
            return new UhiSearchResult("INVALID_REQUEST", null, null, null, "Invalid EkaCare request ID.");
        }

        String encodedId = URLEncoder.encode(requestId.trim(), StandardCharsets.UTF_8).replace("+", "%20");
        EkaCareAbdmService.AbdmResult fetched = ekaCare.sendRequest(
                HttpMethod.GET, SEARCH_PATH + "/" + encodedId, null, null);

        if (!fetched.success()) {
            return new UhiSearchResult("UNAVAILABLE", requestId, null, extractErrorCode(fetched.error()),
                    "EkaCare could not return the blood-bank results. Please retry the search.");
        }

        JsonNode body = asJson(fetched.data());
        String status = firstText(body, "/status", "/data/status");
        if (status == null || status.isBlank()) status = "PROCESSING";

        JsonNode catalog = firstNode(body,
                "/message/catalog",
                "/data/message/catalog",
                "/catalog",
                "/data/catalog");

        String errorCode = firstText(body, "/error_code", "/data/error_code");
        String message = "SUCCESS".equalsIgnoreCase(status)
                ? "Blood-bank results received from EkaCare."
                : "EkaCare search status: " + status + ".";

        return new UhiSearchResult(status.toUpperCase(), requestId, catalog, errorCode, message);
    }

    private String extractErrorCode(String errorBody) {
        if (errorBody == null || errorBody.isBlank()) return null;
        try {
            return firstText(objectMapper.readTree(errorBody), "/code", "/error_code", "/data/error_code");
        } catch (Exception ignored) {
            return null;
        }
    }

    private boolean isConfigured() {
        return appProperties.getEkaClientId() != null && !appProperties.getEkaClientId().isBlank()
                && appProperties.getEkaClientSecret() != null && !appProperties.getEkaClientSecret().isBlank();
    }

    private JsonNode asJson(Object value) {
        if (value == null) return objectMapper.createObjectNode();
        if (value instanceof JsonNode node) return node;
        return objectMapper.valueToTree(value);
    }

    private String firstText(JsonNode node, String... pointers) {
        for (String pointer : pointers) {
            JsonNode value = node.at(pointer);
            if (!value.isMissingNode() && !value.isNull() && !value.asText().isBlank()) {
                return value.asText();
            }
        }
        return null;
    }

    private JsonNode firstNode(JsonNode node, String... pointers) {
        for (String pointer : pointers) {
            JsonNode value = node.at(pointer);
            if (!value.isMissingNode() && !value.isNull()) return value;
        }
        return null;
    }
}
