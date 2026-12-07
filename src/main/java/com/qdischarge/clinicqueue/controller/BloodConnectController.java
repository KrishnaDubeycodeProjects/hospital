package com.qdischarge.clinicqueue.controller;

import com.qdischarge.clinicqueue.security.CurrentUser;
import com.qdischarge.clinicqueue.service.BloodBankDirectoryService;
import com.qdischarge.clinicqueue.service.BloodConnectService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;

@RestController
@RequestMapping("/api/blood-connect")
@RequiredArgsConstructor
public class BloodConnectController {

    private final BloodConnectService bloodConnectService;
    private final BloodBankDirectoryService bloodBankDirectoryService;
    private final CurrentUser currentUser;

    public record DonorRegistrationRequest(
            @NotBlank @Pattern(regexp = "^(AB|A|B|O)[+-]$") String bloodGroup,
            @DecimalMin("-90.0") @DecimalMax("90.0") Double latitude,
            @DecimalMin("-180.0") @DecimalMax("180.0") Double longitude,
            @AssertTrue boolean notificationConsent,
            @AssertTrue boolean locationConsent,
            @Size(max = 120) String donorName,
            @Size(max = 120) String city,
            @Size(max = 30) String source
    ) {}

    public record AvailabilityRequest(
            @NotBlank @Pattern(regexp = "^(AVAILABLE|UNAVAILABLE)$") String availabilityStatus
    ) {}

    public record BloodSearchRequest(
            @NotBlank @Pattern(regexp = "^(AB|A|B|O)[+-]$") String bloodGroup,
            @Size(max = 80) String bloodComponent,
            @DecimalMin("-90.0") @DecimalMax("90.0") Double latitude,
            @DecimalMin("-180.0") @DecimalMax("180.0") Double longitude,
            @DecimalMin("1.0") @DecimalMax("250.0") Double radiusKm,
            @Size(max = 120) String cityOrPincode,
            Boolean useGps
    ) {}

    public record SearchAndNotifyRequest(
            @NotBlank @Pattern(regexp = "^(AB|A|B|O)[+-]$") String bloodGroup,
            @Size(max = 80) String bloodComponent,
            @DecimalMin("-90.0") @DecimalMax("90.0") Double latitude,
            @DecimalMin("-180.0") @DecimalMax("180.0") Double longitude,
            @DecimalMin("1.0") @DecimalMax("250.0") Double radiusKm,
            @Size(max = 120) String cityOrPincode,
            Boolean useGps,
            Integer maxDonors,
            boolean shareRequesterContact,
            @Size(max = 120) String requesterName,
            @Size(max = 160) String patientLocation,
            @Size(max = 30) String urgency,
            @Size(max = 500) String message
    ) {}

    public record ContactRequest(
            @NotNull @Positive Long donorId,
            @NotBlank @Size(max = 80) String bloodComponent,
            boolean shareRequesterContact,
            @Size(max = 120) String requesterName,
            @Size(max = 160) String patientLocation,
            @DecimalMin("-90.0") @DecimalMax("90.0") Double requesterLat,
            @DecimalMin("-180.0") @DecimalMax("180.0") Double requesterLon,
            @Size(max = 30) String urgency,
            @Size(max = 500) String message
    ) {}

    public record ContactDecision(
            @NotBlank @Pattern(regexp = "^(ACCEPTED|DECLINED)$") String status,
            boolean shareContact
    ) {}

    private record ResolvedCenter(double latitude, double longitude, String label) {}

    @GetMapping("/account-prefill")
    public Map<String, Object> getAccountPrefill() {
        return ok(bloodConnectService.getAccountPrefill(currentUser.requirePatientPhone()));
    }

    @GetMapping("/banks/resolve")
    public Map<String, Object> resolveArea(@RequestParam String query) {
        Optional<BloodBankDirectoryService.AreaPoint> area = bloodBankDirectoryService.resolveAreaCoordinates(query);
        if (area.isEmpty()) {
            return ok(Map.of("resolved", false));
        }
        BloodBankDirectoryService.AreaPoint p = area.get();
        return ok(Map.of(
                "resolved", true,
                "latitude", p.latitude(),
                "longitude", p.longitude(),
                "label", p.label()
        ));
    }

    @GetMapping("/donor/me")
    public Map<String, Object> getMyDonorProfile() {
        return ok(bloodConnectService.findProfile(currentUser.requirePatientPhone()));
    }

    @PostMapping({"/donor", "/donors/register"})
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> registerAsDonor(@Valid @RequestBody DonorRegistrationRequest request) {
        String phone = currentUser.requirePatientPhone();
        ResolvedCenter center = resolveCenter(phone, request.latitude(), request.longitude(), request.city(), false);
        return ok(bloodConnectService.register(
                phone,
                request.bloodGroup(),
                center.latitude(),
                center.longitude(),
                request.donorName(),
                request.city() != null && !request.city().isBlank() ? request.city() : center.label(),
                request.source()
        ));
    }

    @PutMapping("/donor/me/availability")
    public Map<String, Object> updateAvailability(@Valid @RequestBody AvailabilityRequest request) {
        return ok(bloodConnectService.setAvailability(
                currentUser.requirePatientPhone(), request.availabilityStatus()));
    }

    @PostMapping("/donor/me/withdraw")
    public Map<String, Object> withdrawDonorRegistration() {
        boolean deleted = bloodConnectService.withdraw(currentUser.requirePatientPhone());
        return ok(Map.of("withdrawn", deleted));
    }

    @PostMapping("/search")
    public Map<String, Object> searchBlood(@Valid @RequestBody BloodSearchRequest request) {
        String requesterPhone = currentUser.requirePatientPhone();
        double radiusKm = request.radiusKm() != null ? request.radiusKm() : 10.0;
        String component = (request.bloodComponent() != null && !request.bloodComponent().isBlank())
                ? request.bloodComponent().trim() : "Whole Blood";
        ResolvedCenter center = resolveCenter(
                requesterPhone, request.latitude(), request.longitude(),
                request.cityOrPincode(), Boolean.TRUE.equals(request.useGps())
        );

        CompletableFuture<List<BloodConnectService.DonorMatch>> localDonorsFuture =
                CompletableFuture.supplyAsync(() -> bloodConnectService.findNearbyDonors(
                        requesterPhone, request.bloodGroup(), center.latitude(),
                        center.longitude(), radiusKm));

        CompletableFuture<List<BloodBankDirectoryService.BloodBankMatch>> bloodBanksFuture =
                CompletableFuture.supplyAsync(() -> bloodBankDirectoryService.findNearby(
                        center.latitude(), center.longitude(), radiusKm, component, request.cityOrPincode()));

        var localDonors = localDonorsFuture.join();
        var bloodBanks = bloodBanksFuture.join();

        Map<String, Object> data = new LinkedHashMap<>();
        data.put("localDonors", localDonors);
        data.put("bloodBanks", bloodBanks);
        data.put("searchCenter", Map.of(
                "latitude", center.latitude(),
                "longitude", center.longitude(),
                "label", center.label(),
                "radiusKm", radiusKm
        ));
        data.put("totalDirectoryBanks", bloodBankDirectoryService.totalCount());
        data.put("notice", "Community donors and verified blood bank directory results are displayed separately. Call or confirm compatibility before visiting.");
        return ok(data);
    }

    @PostMapping("/search-and-notify")
    public Map<String, Object> searchAndNotifyNearest(@Valid @RequestBody SearchAndNotifyRequest request) {
        String requesterPhone = currentUser.requirePatientPhone();
        double radiusKm = request.radiusKm() != null ? request.radiusKm() : 10.0;
        String component = (request.bloodComponent() != null && !request.bloodComponent().isBlank())
                ? request.bloodComponent().trim() : "Whole Blood";
        ResolvedCenter center = resolveCenter(
                requesterPhone, request.latitude(), request.longitude(),
                request.cityOrPincode(), Boolean.TRUE.equals(request.useGps())
        );
        String resolvedLoc = (request.patientLocation() != null && !request.patientLocation().isBlank())
                ? request.patientLocation() : center.label();

        CompletableFuture<List<BloodConnectService.NotifySummary>> notifyFuture =
                CompletableFuture.supplyAsync(() -> bloodConnectService.searchAndNotifyNearest(
                        requesterPhone,
                        request.bloodGroup(),
                        component,
                        center.latitude(),
                        center.longitude(),
                        radiusKm,
                        request.maxDonors() != null ? request.maxDonors() : 5,
                        request.shareRequesterContact(),
                        request.requesterName(),
                        resolvedLoc,
                        request.urgency(),
                        request.message()
                ));

        CompletableFuture<List<BloodBankDirectoryService.BloodBankMatch>> bloodBanksFuture =
                CompletableFuture.supplyAsync(() -> bloodBankDirectoryService.findNearby(
                        center.latitude(), center.longitude(), radiusKm, component, request.cityOrPincode()));

        var notified = notifyFuture.join();
        var bloodBanks = bloodBanksFuture.join();

        Map<String, Object> data = new LinkedHashMap<>();
        data.put("notifiedDonors", notified);
        data.put("notifiedCount", notified.size());
        data.put("bloodBanks", bloodBanks);
        data.put("searchCenter", Map.of(
                "latitude", center.latitude(),
                "longitude", center.longitude(),
                "label", center.label(),
                "radiusKm", radiusKm
        ));
        data.put("notice", "Matched nearby people have been sent a WhatsApp request with a portal link to view your details and reply I accept.");
        return ok(data);
    }

    @PostMapping("/requests")
    public Map<String, Object> createContactRequest(@Valid @RequestBody ContactRequest request) {
        BloodConnectService.NotifySummary summary = bloodConnectService.createAndDispatchRequest(
                currentUser.requirePatientPhone(),
                request.donorId(),
                request.bloodComponent(),
                request.shareRequesterContact(),
                request.requesterName(),
                request.patientLocation(),
                request.requesterLat(),
                request.requesterLon(),
                request.urgency(),
                request.message(),
                null,
                false
        );
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("requestId", summary.requestId());
        data.put("requestCode", summary.requestCode());
        data.put("donorId", summary.donorId());
        data.put("donorCode", summary.donorCode());
        data.put("whatsappDispatched", summary.whatsappDispatched());
        data.put("status", summary.status());
        return ok(data);
    }

    @GetMapping("/requests/incoming")
    public Map<String, Object> getIncomingRequests() {
        return ok(bloodConnectService.getIncomingRequests(currentUser.requirePatientPhone()));
    }

    @GetMapping("/requests/outgoing")
    public Map<String, Object> getOutgoingRequests() {
        return ok(bloodConnectService.getOutgoingRequests(currentUser.requirePatientPhone()));
    }

    @GetMapping("/requests/{requestId}")
    public Map<String, Object> getRequestDetail(@PathVariable long requestId) {
        return ok(bloodConnectService.getRequestDetail(currentUser.requirePatientPhone(), requestId));
    }

    @PutMapping("/requests/{requestId}")
    public Map<String, Object> respondToRequest(
            @PathVariable long requestId,
            @Valid @RequestBody ContactDecision decision) {
        BloodConnectService.MatchHandoff handoff = bloodConnectService.respondToRequest(
                currentUser.requirePatientPhone(),
                requestId,
                decision.status(),
                decision.shareContact()
        );
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("updated", true);
        data.put("handoff", handoff);
        return ok(data);
    }

    private ResolvedCenter resolveCenter(String phone, Double lat, Double lon, String cityOrPincode, boolean useGps) {
        if (!useGps && cityOrPincode != null && !cityOrPincode.isBlank()) {
            Optional<BloodBankDirectoryService.AreaPoint> area = bloodBankDirectoryService.resolveAreaCoordinates(cityOrPincode);
            if (area.isPresent()) {
                return new ResolvedCenter(area.get().latitude(), area.get().longitude(), area.get().label());
            }
        }
        if (lat != null && lon != null) {
            String label = (cityOrPincode != null && !cityOrPincode.isBlank()) ? cityOrPincode.trim() : "GPS Location";
            return new ResolvedCenter(lat, lon, label);
        }
        if (cityOrPincode != null && !cityOrPincode.isBlank()) {
            Optional<BloodBankDirectoryService.AreaPoint> area = bloodBankDirectoryService.resolveAreaCoordinates(cityOrPincode);
            if (area.isPresent()) {
                return new ResolvedCenter(area.get().latitude(), area.get().longitude(), area.get().label());
            }
        }
        BloodConnectService.AccountPrefill prefill = bloodConnectService.getAccountPrefill(phone);
        double dLat = prefill.defaultLatitude() != null ? prefill.defaultLatitude() : 19.2183;
        double dLon = prefill.defaultLongitude() != null ? prefill.defaultLongitude() : 72.9781;
        String label = prefill.city() != null && !prefill.city().isBlank() ? prefill.city() : "Hospital Area";
        return new ResolvedCenter(dLat, dLon, label);
    }

    private Map<String, Object> ok(Object data) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("success", true);
        body.put("data", data);
        return body;
    }
}
