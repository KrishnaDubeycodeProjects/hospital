package com.qdischarge.clinicqueue.service;

import com.qdischarge.clinicqueue.bot.Lang;
import com.qdischarge.clinicqueue.bot.WaSessionService;
import com.qdischarge.clinicqueue.config.AppProperties;
import com.qdischarge.clinicqueue.dto.FamilyUnitDto;
import com.qdischarge.clinicqueue.dto.WaButton;
import com.qdischarge.clinicqueue.security.JwtService;
import com.qdischarge.clinicqueue.util.PhoneNormalizer;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

@Service
@Slf4j
public class BloodConnectService {

    private static final Pattern BLOOD_GROUP = Pattern.compile("^(AB|A|B|O)[+-]$");
    private static final double FALLBACK_LAT = 19.2183;
    private static final double FALLBACK_LON = 72.9781;

    private final JdbcTemplate jdbc;
    private final WhatsAppService whatsAppService;
    private final AppProperties appProperties;
    private final JwtService jwtService;
    private final FamilyUnitService familyUnitService;
    private final TwilioStudioCallService twilioStudioCallService;
    private final WaSessionService waSessionService;

    @Autowired
    public BloodConnectService(
            JdbcTemplate jdbc,
            WhatsAppService whatsAppService,
            AppProperties appProperties,
            JwtService jwtService,
            FamilyUnitService familyUnitService,
            TwilioStudioCallService twilioStudioCallService,
            WaSessionService waSessionService) {
        this.jdbc = jdbc;
        this.whatsAppService = whatsAppService;
        this.appProperties = appProperties;
        this.jwtService = jwtService;
        this.familyUnitService = familyUnitService;
        this.twilioStudioCallService = twilioStudioCallService;
        this.waSessionService = waSessionService;
    }

    public BloodConnectService(
            JdbcTemplate jdbc,
            WhatsAppService whatsAppService,
            AppProperties appProperties,
            JwtService jwtService,
            FamilyUnitService familyUnitService) {
        this(jdbc, whatsAppService, appProperties, jwtService, familyUnitService, null, null);
    }

    public BloodConnectService(JdbcTemplate jdbc) {
        this(jdbc, null, null, null, null, null, null);
    }

    public record DonorProfile(
            Long donorId,
            String donorCode,
            String bloodGroup,
            String availabilityStatus,
            String verificationStatus,
            String lastConfirmedAt,
            String donorName,
            String city,
            Double latitude,
            Double longitude,
            String source
    ) {}

    public record AccountPrefill(
            boolean registeredDonor,
            String phone,
            String name,
            String city,
            Double defaultLatitude,
            Double defaultLongitude,
            DonorProfile donorProfile
    ) {}

    public record DonorMatch(
            long donorId,
            String donorCode,
            String bloodGroup,
            double distanceKm,
            String verificationStatus,
            String lastConfirmedAt,
            String donorName,
            String city
    ) {}

    public record IncomingRequest(
            long requestId,
            String requestCode,
            String bloodGroup,
            String bloodComponent,
            String status,
            String requesterPhone,
            String requesterName,
            String patientLocation,
            String urgency,
            String message,
            Double distanceKm,
            String createdAt,
            String respondedAt,
            String whatsappUrl
    ) {}

    public record OutgoingRequest(
            long requestId,
            String requestCode,
            long donorId,
            String donorCode,
            String donorName,
            String donorCity,
            String bloodGroup,
            String bloodComponent,
            String status,
            String donorPhone,
            String patientLocation,
            String urgency,
            String message,
            Double distanceKm,
            String createdAt,
            String respondedAt,
            String whatsappUrl
    ) {}

    public record RequestDetail(
            long requestId,
            String requestCode,
            long donorId,
            String donorCode,
            String bloodGroup,
            String bloodComponent,
            String status,
            boolean shareContact,
            boolean shareRequesterContact,
            String requesterName,
            String donorName,
            String patientLocation,
            String donorCity,
            String urgency,
            String message,
            Double distanceKm,
            String requesterPhone,
            String donorPhone,
            String counterpartyWhatsappUrl,
            String role,
            String portalUrl,
            String createdAt,
            String respondedAt
    ) {}

    public record NotifySummary(
            long requestId,
            String requestCode,
            long donorId,
            String donorCode,
            String donorName,
            String donorCity,
            double distanceKm,
            boolean whatsappDispatched,
            String status
    ) {}

    public record MatchHandoff(
            long requestId,
            String requestCode,
            long donorId,
            String donorCode,
            String status,
            String bloodGroup,
            String bloodComponent,
            String requesterPhone,
            String donorPhone,
            String requesterName,
            String donorName,
            String requesterWhatsappUrl,
            String donorWhatsappUrl,
            String portalUrl
    ) {}

    @Transactional
    public DonorProfile register(String rawPhone, String rawBloodGroup, double latitude, double longitude) {
        return register(rawPhone, rawBloodGroup, latitude, longitude, null, null, "WEB");
    }

    @Transactional
    public DonorProfile register(String rawPhone, String rawBloodGroup, double latitude, double longitude,
                                 String donorName, String city, String source) {
        String phone = normalizePhone(rawPhone);
        String bloodGroup = normalizeBloodGroup(rawBloodGroup);

        if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "A valid location is required.");
        }

        // Keep only an approximate location. The UI explains this before consent is collected.
        double approximateLatitude = Math.round(latitude * 1000.0) / 1000.0;
        double approximateLongitude = Math.round(longitude * 1000.0) / 1000.0;

        String resolvedName = cleanOptional(donorName, 120);
        if (resolvedName == null) {
            resolvedName = resolveAccountName(phone);
        }
        String resolvedCity = cleanOptional(city, 120);
        String resolvedSource = normalizeSource(source);

        Long id = jdbc.queryForObject("""
                INSERT INTO blood_donors
                    (phone, blood_group, latitude, longitude, availability_status,
                     notification_consent, location_consent, notification_consent_at,
                     location_consent_at, consent_version, group_verification_status,
                     donor_name, city, source, last_confirmed_at, created_at, updated_at)
                VALUES (?, ?, ?, ?, 'AVAILABLE', TRUE, TRUE, NOW(), NOW(), 'blood-connect-v1',
                        'SELF_REPORTED', ?, ?, ?, NOW(), NOW(), NOW())
                ON CONFLICT (phone) DO UPDATE SET
                    blood_group = EXCLUDED.blood_group,
                    latitude = EXCLUDED.latitude,
                    longitude = EXCLUDED.longitude,
                    donor_name = COALESCE(EXCLUDED.donor_name, blood_donors.donor_name),
                    city = COALESCE(EXCLUDED.city, blood_donors.city),
                    source = COALESCE(EXCLUDED.source, blood_donors.source),
                    notification_consent = TRUE,
                    location_consent = TRUE,
                    notification_consent_at = NOW(),
                    location_consent_at = NOW(),
                    consent_version = 'blood-connect-v1',
                    last_confirmed_at = NOW(),
                    updated_at = NOW()
                RETURNING id
                """, Long.class, phone, bloodGroup, approximateLatitude, approximateLongitude,
                resolvedName, resolvedCity, resolvedSource);

        if (id != null && id > 0) {
            jdbc.update("""
                    UPDATE blood_donors
                    SET donor_code = COALESCE(donor_code, ?)
                    WHERE id = ?
                    """, formatDonorCode(id), id);
        }

        return findProfile(phone);
    }

    public DonorProfile findProfile(String rawPhone) {
        String phone = normalizePhone(rawPhone);
        List<DonorProfile> rows = jdbc.query("""
                SELECT id, donor_code, blood_group, availability_status, group_verification_status,
                       last_confirmed_at, donor_name, city, latitude, longitude, source
                FROM blood_donors
                WHERE phone = ?
                """, (rs, rowNum) -> {
            long id = rs.getLong("id");
            String code = rs.getString("donor_code");
            return new DonorProfile(
                    id,
                    (code != null && !code.isBlank()) ? code : formatDonorCode(id),
                    rs.getString("blood_group"),
                    rs.getString("availability_status"),
                    rs.getString("group_verification_status"),
                    timestampString(rs.getTimestamp("last_confirmed_at")),
                    rs.getString("donor_name"),
                    rs.getString("city"),
                    (Double) rs.getObject("latitude"),
                    (Double) rs.getObject("longitude"),
                    rs.getString("source")
            );
        }, phone);
        return rows.isEmpty() ? null : rows.get(0);
    }

    public AccountPrefill getAccountPrefill(String rawPhone) {
        String phone = normalizePhone(rawPhone);
        DonorProfile profile = findProfile(phone);
        String name = profile != null && profile.donorName() != null ? profile.donorName() : resolveAccountName(phone);
        double[] defaultCoords = resolveDefaultCoordinates();
        String city = profile != null && profile.city() != null ? profile.city() : resolveDefaultCity();
        double lat = profile != null && profile.latitude() != null ? profile.latitude() : defaultCoords[0];
        double lon = profile != null && profile.longitude() != null ? profile.longitude() : defaultCoords[1];
        return new AccountPrefill(profile != null, phone, name, city, lat, lon, profile);
    }

    public DonorProfile setAvailability(String rawPhone, String status) {
        String phone = normalizePhone(rawPhone);
        String normalizedStatus = status == null ? "" : status.trim().toUpperCase(Locale.ROOT);
        if (!"AVAILABLE".equals(normalizedStatus) && !"UNAVAILABLE".equals(normalizedStatus)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Availability must be AVAILABLE or UNAVAILABLE.");
        }

        int updated = jdbc.update("""
                UPDATE blood_donors
                SET availability_status = ?, last_confirmed_at = NOW(), updated_at = NOW()
                WHERE phone = ?
                """, normalizedStatus, phone);
        if (updated == 0) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Register as a donor first.");
        }
        return findProfile(phone);
    }

    public boolean withdraw(String rawPhone) {
        return jdbc.update("DELETE FROM blood_donors WHERE phone = ?", normalizePhone(rawPhone)) > 0;
    }

    public List<DonorMatch> findNearbyDonors(String rawRequesterPhone, String rawBloodGroup,
                                              double latitude, double longitude, double radiusKm) {
        String requesterPhone = normalizePhone(rawRequesterPhone);
        String bloodGroup = normalizeBloodGroup(rawBloodGroup);
        if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180
                || radiusKm < 1 || radiusKm > 250) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Search location or radius is invalid.");
        }

        return jdbc.query("""
                WITH candidate_donors AS (
                    SELECT id, donor_code, blood_group, group_verification_status, last_confirmed_at,
                           donor_name, city,
                           6371.0 * 2.0 * ASIN(SQRT(LEAST(1.0,
                               POWER(SIN(RADIANS(latitude - ?) / 2.0), 2.0)
                               + COS(RADIANS(?)) * COS(RADIANS(latitude))
                               * POWER(SIN(RADIANS(longitude - ?) / 2.0), 2.0)
                           ))) AS distance_km
                    FROM blood_donors
                    WHERE blood_group = ?
                      AND phone <> ?
                      AND availability_status = 'AVAILABLE'
                      AND notification_consent = TRUE
                      AND location_consent = TRUE
                      AND last_confirmed_at >= NOW() - INTERVAL '90 days'
                )
                SELECT id, donor_code, blood_group, distance_km, group_verification_status,
                       last_confirmed_at, donor_name, city
                FROM candidate_donors
                WHERE distance_km <= ?
                ORDER BY distance_km ASC
                LIMIT 50
                """, (rs, rowNum) -> {
            long id = rs.getLong("id");
            String code = rs.getString("donor_code");
            return new DonorMatch(
                    id,
                    (code != null && !code.isBlank()) ? code : formatDonorCode(id),
                    rs.getString("blood_group"),
                    Math.round(rs.getDouble("distance_km") * 10.0) / 10.0,
                    rs.getString("group_verification_status"),
                    timestampString(rs.getTimestamp("last_confirmed_at")),
                    rs.getString("donor_name"),
                    rs.getString("city")
            );
        }, latitude, latitude, longitude, bloodGroup, requesterPhone, radiusKm);
    }

    @Transactional
    public long createContactRequest(String rawRequesterPhone, long donorId,
                                     String bloodComponent, boolean shareRequesterContact) {
        return createAndDispatchRequest(
                rawRequesterPhone, donorId, bloodComponent, shareRequesterContact,
                null, null, null, null, "NORMAL", null, null, false
        ).requestId();
    }

    @Transactional
    public NotifySummary createAndDispatchRequest(
            String rawRequesterPhone,
            long donorId,
            String bloodComponent,
            boolean shareRequesterContact,
            String requesterName,
            String patientLocation,
            Double requesterLat,
            Double requesterLon,
            String urgency,
            String customMessage,
            Double distanceKm,
            boolean reusePendingIfExists) {
        String requesterPhone = normalizePhone(rawRequesterPhone);
        if (bloodComponent == null || bloodComponent.isBlank() || bloodComponent.length() > 80) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose a valid blood component.");
        }

        List<Map<String, Object>> donorRows = jdbc.queryForList("""
                SELECT id, phone, blood_group, donor_code, donor_name, city, latitude, longitude
                FROM blood_donors
                WHERE id = ? AND availability_status = 'AVAILABLE'
                  AND notification_consent = TRUE AND location_consent = TRUE
                """, donorId);
        if (donorRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "This donor is no longer available.");
        }
        Map<String, Object> donor = donorRows.get(0);
        String donorPhone = String.valueOf(donor.get("phone"));
        String donorBloodGroup = String.valueOf(donor.get("blood_group"));
        String donorCode = donor.get("donor_code") != null && !String.valueOf(donor.get("donor_code")).isBlank()
                ? String.valueOf(donor.get("donor_code")) : formatDonorCode(donorId);
        String donorName = donor.get("donor_name") != null ? String.valueOf(donor.get("donor_name")) : null;
        String donorCity = donor.get("city") != null ? String.valueOf(donor.get("city")) : null;

        if (requesterPhone.equals(donorPhone)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "You cannot request yourself.");
        }

        Double effectiveDistance = distanceKm;
        if (effectiveDistance == null && requesterLat != null && requesterLon != null
                && donor.get("latitude") instanceof Number dLat && donor.get("longitude") instanceof Number dLon) {
            effectiveDistance = Math.round(haversineKm(requesterLat, requesterLon, dLat.doubleValue(), dLon.doubleValue()) * 10.0) / 10.0;
        }
        double roundedDistance = effectiveDistance != null ? effectiveDistance : 0.0;

        List<Map<String, Object>> pendingRows = jdbc.queryForList("""
                SELECT id, request_code, status
                FROM blood_donor_contact_requests
                WHERE donor_id = ? AND requester_phone = ? AND status = 'PENDING'
                ORDER BY created_at DESC LIMIT 1
                """, donorId, requesterPhone);
        if (!pendingRows.isEmpty()) {
            if (!reusePendingIfExists) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "A contact request is already pending.");
            }
            long existingId = ((Number) pendingRows.get(0).get("id")).longValue();
            String existingCode = pendingRows.get(0).get("request_code") != null
                    ? String.valueOf(pendingRows.get(0).get("request_code"))
                    : formatRequestCode(existingId);
            return new NotifySummary(existingId, existingCode, donorId, donorCode, donorName, donorCity, roundedDistance, false, "PENDING");
        }

        String resolvedRequesterName = cleanOptional(requesterName, 120);
        if (resolvedRequesterName == null) {
            resolvedRequesterName = resolveAccountName(requesterPhone);
        }
        String resolvedLocation = cleanOptional(patientLocation, 160);
        String normalizedUrgency = normalizeUrgency(urgency);
        String cleanedMessage = cleanOptional(customMessage, 500);

        Long requestId = jdbc.queryForObject("""
                INSERT INTO blood_donor_contact_requests
                    (donor_id, requester_phone, blood_component, share_requester_contact,
                     status, requester_name, patient_location, requester_lat, requester_lon,
                     urgency, message, distance_km, created_at)
                VALUES (?, ?, ?, ?, 'PENDING', ?, ?, ?, ?, ?, ?, ?, NOW())
                RETURNING id
                """, Long.class,
                donorId, requesterPhone, bloodComponent.trim(), shareRequesterContact,
                resolvedRequesterName, resolvedLocation, requesterLat, requesterLon,
                normalizedUrgency, cleanedMessage, effectiveDistance);

        long finalId = requestId == null ? 0L : requestId;
        String requestCode = formatRequestCode(finalId);
        if (finalId > 0) {
            jdbc.update("UPDATE blood_donor_contact_requests SET request_code = ? WHERE id = ?", requestCode, finalId);
        }

        boolean dispatched = sendDonorAlertWhatsApp(
                finalId, requestCode, donorPhone, donorBloodGroup, bloodComponent.trim(),
                shareRequesterContact ? resolvedRequesterName : null,
                resolvedLocation, normalizedUrgency, cleanedMessage, effectiveDistance
        );
        if (dispatched && finalId > 0) {
            jdbc.update("UPDATE blood_donor_contact_requests SET whatsapp_sent_at = NOW() WHERE id = ?", finalId);
        }

        return new NotifySummary(finalId, requestCode, donorId, donorCode, donorName, donorCity, roundedDistance, dispatched, "PENDING");
    }

    @Transactional
    public List<NotifySummary> searchAndNotifyNearest(
            String rawRequesterPhone,
            String bloodGroup,
            String bloodComponent,
            double latitude,
            double longitude,
            double radiusKm,
            int maxDonors,
            boolean shareRequesterContact,
            String requesterName,
            String patientLocation,
            String urgency,
            String message) {
        int capped = Math.max(1, Math.min(maxDonors <= 0 ? 3 : maxDonors, 5));
        List<DonorMatch> matches = findNearbyDonors(rawRequesterPhone, bloodGroup, latitude, longitude, radiusKm);
        List<NotifySummary> results = new ArrayList<>();
        for (DonorMatch match : matches) {
            if (results.size() >= capped) {
                break;
            }
            NotifySummary summary = createAndDispatchRequest(
                    rawRequesterPhone,
                    match.donorId(),
                    bloodComponent,
                    shareRequesterContact,
                    requesterName,
                    patientLocation,
                    latitude,
                    longitude,
                    urgency,
                    message,
                    match.distanceKm(),
                    true
            );
            results.add(summary);
        }
        return results;
    }

    public List<IncomingRequest> getIncomingRequests(String rawDonorPhone) {
        String donorPhone = normalizePhone(rawDonorPhone);
        return jdbc.query("""
                SELECT r.id, r.request_code, d.blood_group, r.blood_component, r.status,
                       CASE WHEN r.share_requester_contact THEN r.requester_phone ELSE NULL END AS requester_phone,
                       CASE WHEN r.share_requester_contact THEN r.requester_name ELSE NULL END AS requester_name,
                       r.patient_location, r.urgency, r.message, r.distance_km,
                       r.created_at, r.responded_at
                FROM blood_donor_contact_requests r
                JOIN blood_donors d ON d.id = r.donor_id
                WHERE d.phone = ?
                ORDER BY CASE WHEN r.status = 'PENDING' THEN 0 ELSE 1 END, r.created_at DESC
                LIMIT 50
                """, (rs, rowNum) -> {
            long reqId = rs.getLong("id");
            String status = rs.getString("status");
            String reqPhone = rs.getString("requester_phone");
            String code = rs.getString("request_code");
            String waUrl = ("ACCEPTED".equals(status) && reqPhone != null) ? buildWaMeUrl(reqPhone) : null;
            return new IncomingRequest(
                    reqId,
                    (code != null && !code.isBlank()) ? code : formatRequestCode(reqId),
                    rs.getString("blood_group"),
                    rs.getString("blood_component"),
                    status,
                    reqPhone,
                    rs.getString("requester_name"),
                    rs.getString("patient_location"),
                    rs.getString("urgency"),
                    rs.getString("message"),
                    (Double) rs.getObject("distance_km"),
                    timestampString(rs.getTimestamp("created_at")),
                    timestampString(rs.getTimestamp("responded_at")),
                    waUrl
            );
        }, donorPhone);
    }

    public List<OutgoingRequest> getOutgoingRequests(String rawRequesterPhone) {
        String requesterPhone = normalizePhone(rawRequesterPhone);
        return jdbc.query("""
                SELECT r.id, r.request_code, d.id AS donor_id, d.donor_code, d.donor_name, d.city AS donor_city,
                       d.blood_group, r.blood_component, r.status,
                       CASE WHEN r.status = 'ACCEPTED' AND r.share_contact AND r.share_requester_contact
                            THEN d.phone ELSE NULL END AS donor_phone,
                       r.patient_location, r.urgency, r.message, r.distance_km,
                       r.created_at, r.responded_at
                FROM blood_donor_contact_requests r
                JOIN blood_donors d ON d.id = r.donor_id
                WHERE r.requester_phone = ?
                ORDER BY r.created_at DESC
                LIMIT 50
                """, (rs, rowNum) -> {
            long reqId = rs.getLong("id");
            long donorId = rs.getLong("donor_id");
            String reqCode = rs.getString("request_code");
            String donorCode = rs.getString("donor_code");
            String donorPhone = rs.getString("donor_phone");
            String waUrl = donorPhone != null ? buildWaMeUrl(donorPhone) : null;
            return new OutgoingRequest(
                    reqId,
                    (reqCode != null && !reqCode.isBlank()) ? reqCode : formatRequestCode(reqId),
                    donorId,
                    (donorCode != null && !donorCode.isBlank()) ? donorCode : formatDonorCode(donorId),
                    rs.getString("donor_name"),
                    rs.getString("donor_city"),
                    rs.getString("blood_group"),
                    rs.getString("blood_component"),
                    rs.getString("status"),
                    donorPhone,
                    rs.getString("patient_location"),
                    rs.getString("urgency"),
                    rs.getString("message"),
                    (Double) rs.getObject("distance_km"),
                    timestampString(rs.getTimestamp("created_at")),
                    timestampString(rs.getTimestamp("responded_at")),
                    waUrl
            );
        }, requesterPhone);
    }

    public RequestDetail getRequestDetail(String rawCallerPhone, long requestId) {
        String callerPhone = normalizePhone(rawCallerPhone);
        List<Map<String, Object>> rows = jdbc.queryForList("""
                SELECT r.id, r.request_code, r.donor_id, r.requester_phone, r.blood_component,
                       r.share_requester_contact, r.status, r.share_contact,
                       r.requester_name, r.patient_location, r.urgency, r.message, r.distance_km,
                       r.created_at, r.responded_at,
                       d.donor_code, d.phone AS donor_phone, d.blood_group, d.donor_name, d.city AS donor_city
                FROM blood_donor_contact_requests r
                JOIN blood_donors d ON d.id = r.donor_id
                WHERE r.id = ?
                """, requestId);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Blood request not found.");
        }
        Map<String, Object> row = rows.get(0);
        String requesterPhone = String.valueOf(row.get("requester_phone"));
        String donorPhone = String.valueOf(row.get("donor_phone"));
        boolean isDonor = PhoneNormalizer.matches(callerPhone, donorPhone);
        boolean isRequester = PhoneNormalizer.matches(callerPhone, requesterPhone);
        if (!isDonor && !isRequester) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "You are not part of this blood request.");
        }

        long donorId = ((Number) row.get("donor_id")).longValue();
        String reqCode = row.get("request_code") != null ? String.valueOf(row.get("request_code")) : formatRequestCode(requestId);
        String donorCode = row.get("donor_code") != null ? String.valueOf(row.get("donor_code")) : formatDonorCode(donorId);
        String status = String.valueOf(row.get("status"));
        boolean shareContact = Boolean.TRUE.equals(row.get("share_contact"));
        boolean shareReqContact = Boolean.TRUE.equals(row.get("share_requester_contact"));

        String visibleRequesterPhone = (isRequester || shareReqContact) ? requesterPhone : null;
        String visibleDonorPhone = (isDonor || ("ACCEPTED".equals(status) && shareContact && shareReqContact)) ? donorPhone : null;
        String counterpartyPhone = isDonor ? visibleRequesterPhone : visibleDonorPhone;
        String counterpartyWaUrl = ("ACCEPTED".equals(status) && counterpartyPhone != null) ? buildWaMeUrl(counterpartyPhone) : null;

        String role = isDonor ? "DONOR" : "REQUESTER";
        String portalUrl = buildPortalUrl("/blood-connect", callerPhone, Map.of("requestId", String.valueOf(requestId)));

        return new RequestDetail(
                requestId,
                reqCode,
                donorId,
                donorCode,
                String.valueOf(row.get("blood_group")),
                String.valueOf(row.get("blood_component")),
                status,
                shareContact,
                shareReqContact,
                (isRequester || shareReqContact || "ACCEPTED".equals(status)) ? strOrNull(row.get("requester_name")) : null,
                strOrNull(row.get("donor_name")),
                strOrNull(row.get("patient_location")),
                strOrNull(row.get("donor_city")),
                strOrNull(row.get("urgency")),
                strOrNull(row.get("message")),
                numToDouble(row.get("distance_km")),
                visibleRequesterPhone,
                visibleDonorPhone,
                counterpartyWaUrl,
                role,
                portalUrl,
                timestampString((Timestamp) row.get("created_at")),
                timestampString((Timestamp) row.get("responded_at"))
        );
    }

    public Long findLatestPendingRequestIdForDonor(String rawDonorPhone) {
        String donorPhone = normalizePhone(rawDonorPhone);
        List<Long> ids = jdbc.query("""
                SELECT r.id
                FROM blood_donor_contact_requests r
                JOIN blood_donors d ON d.id = r.donor_id
                WHERE d.phone = ? AND r.status = 'PENDING'
                ORDER BY r.created_at DESC
                LIMIT 1
                """, (rs, rowNum) -> rs.getLong("id"), donorPhone);
        return ids.isEmpty() ? null : ids.get(0);
    }

    @Transactional
    public MatchHandoff respondToRequest(String rawDonorPhone, long requestId, String status, boolean shareContact) {
        String donorPhone = normalizePhone(rawDonorPhone);
        String normalizedStatus = status == null ? "" : status.trim().toUpperCase(Locale.ROOT);
        if (!"ACCEPTED".equals(normalizedStatus) && !"DECLINED".equals(normalizedStatus)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Response must be ACCEPTED or DECLINED.");
        }
        boolean consentToShare = "ACCEPTED".equals(normalizedStatus) && shareContact;
        int updated = jdbc.update("""
                UPDATE blood_donor_contact_requests r
                SET status = ?, share_contact = ?, responded_at = NOW()
                FROM blood_donors d
                WHERE r.donor_id = d.id AND d.phone = ?
                  AND r.id = ? AND r.status = 'PENDING'
                """, normalizedStatus, consentToShare, donorPhone, requestId);
        if (updated == 0) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Pending request not found for this donor.");
        }

        List<Map<String, Object>> rows = jdbc.queryForList("""
                SELECT r.id, r.request_code, r.donor_id, r.requester_phone, r.blood_component,
                       r.share_requester_contact, r.share_contact, r.requester_name, r.patient_location,
                       d.donor_code, d.phone AS donor_phone, d.blood_group, d.donor_name, d.city AS donor_city
                FROM blood_donor_contact_requests r
                JOIN blood_donors d ON d.id = r.donor_id
                WHERE r.id = ?
                """, requestId);
        Map<String, Object> row = rows.get(0);
        long donorId = ((Number) row.get("donor_id")).longValue();
        String reqCode = row.get("request_code") != null ? String.valueOf(row.get("request_code")) : formatRequestCode(requestId);
        String donorCode = row.get("donor_code") != null ? String.valueOf(row.get("donor_code")) : formatDonorCode(donorId);
        String requesterPhone = String.valueOf(row.get("requester_phone"));
        String bloodGroup = String.valueOf(row.get("blood_group"));
        String bloodComponent = String.valueOf(row.get("blood_component"));
        boolean shareReq = Boolean.TRUE.equals(row.get("share_requester_contact"));
        String requesterName = strOrNull(row.get("requester_name"));
        String donorName = strOrNull(row.get("donor_name"));
        String patientLocation = strOrNull(row.get("patient_location"));

        String visibleRequesterPhone = ("ACCEPTED".equals(normalizedStatus) && shareReq) ? requesterPhone : null;
        String visibleDonorPhone = ("ACCEPTED".equals(normalizedStatus) && consentToShare && shareReq) ? donorPhone : null;
        String requesterWaUrl = visibleRequesterPhone != null ? buildWaMeUrl(visibleRequesterPhone) : null;
        String donorWaUrl = visibleDonorPhone != null ? buildWaMeUrl(visibleDonorPhone) : null;
        String portalUrl = buildPortalUrl("/blood-connect", donorPhone, Map.of("requestId", String.valueOf(requestId)));

        if ("ACCEPTED".equals(normalizedStatus)) {
            triggerDonorAcceptedCall(
                    reqCode, bloodGroup, bloodComponent,
                    requesterPhone, requesterName, donorName, patientLocation,
                    consentToShare && shareReq
            );
            sendAcceptanceHandoffMessages(
                    requestId, reqCode, donorCode, bloodGroup, bloodComponent,
                    requesterPhone, donorPhone, requesterName, donorName, patientLocation,
                    consentToShare, shareReq, requesterWaUrl, donorWaUrl
            );
        }

        return new MatchHandoff(
                requestId, reqCode, donorId, donorCode, normalizedStatus,
                bloodGroup, bloodComponent,
                visibleRequesterPhone, visibleDonorPhone,
                requesterName, donorName,
                requesterWaUrl, donorWaUrl, portalUrl
        );
    }

    private boolean sendDonorAlertWhatsApp(
            long requestId,
            String requestCode,
            String donorPhone,
            String bloodGroup,
            String bloodComponent,
            String visibleRequesterName,
            String patientLocation,
            String urgency,
            String customMessage,
            Double distanceKm) {
        if (whatsAppService == null) {
            return false;
        }
        try {
            String portalUrl = buildPortalUrl("/blood-connect", donorPhone, Map.of("requestId", String.valueOf(requestId)));
            StringBuilder body = new StringBuilder();
            body.append("Someone nearby urgently needs *").append(bloodGroup).append("* (").append(bloodComponent).append(").");
            if (distanceKm != null && distanceKm > 0) {
                body.append("\n📍 Distance: ~").append(distanceKm).append(" km away");
            }
            if (patientLocation != null && !patientLocation.isBlank()) {
                body.append("\n🏥 Location: ").append(patientLocation);
            }
            if (urgency != null && !"NORMAL".equalsIgnoreCase(urgency)) {
                body.append("\n🚨 Urgency: *").append(urgency).append("*");
            }
            if (visibleRequesterName != null && !visibleRequesterName.isBlank()) {
                body.append("\n👤 Requester: ").append(visibleRequesterName);
            }
            if (customMessage != null && !customMessage.isBlank()) {
                body.append("\n💬 Note: ").append(customMessage);
            }
            if (portalUrl != null) {
                body.append("\n\n🔗 *Full requirement & messages:*\n").append(portalUrl);
            }
            body.append("\n\nTap *✅ I accept* or reply *\"I accept\"* to share your contact and start chatting.");

            List<WaButton> buttons = List.of(
                    new WaButton("blood_accept_" + requestId, "✅ I accept"),
                    new WaButton("blood_decline_" + requestId, "❌ Decline")
            );
            String clinic = appProperties != null ? appProperties.getClinicName() : "AarogyaFlow";
            whatsAppService.sendButtonsMessage(donorPhone, "🩸 BLOOD REQUEST " + requestCode, body.toString(), buttons, clinic);
            return true;
        } catch (Exception e) {
            log.warn("Failed to send Blood Connect WhatsApp alert for request {}: {}", requestId, e.getMessage());
            return false;
        }
    }

    private void sendAcceptanceHandoffMessages(
            long requestId,
            String requestCode,
            String donorCode,
            String bloodGroup,
            String bloodComponent,
            String requesterPhone,
            String donorPhone,
            String requesterName,
            String donorName,
            String patientLocation,
            boolean donorSharedContact,
            boolean requesterSharedContact,
            String requesterWaUrl,
            String donorWaUrl) {
        if (whatsAppService == null) {
            return;
        }
        try {
            String requesterPortalUrl = buildPortalUrl("/blood-connect", requesterPhone, Map.of("requestId", String.valueOf(requestId)));
            String donorPortalUrl = buildPortalUrl("/blood-connect", donorPhone, Map.of("requestId", String.valueOf(requestId)));

            StringBuilder reqMsg = new StringBuilder();
            reqMsg.append("✅ *Blood Match Accepted!*\n")
                    .append("🆔 Match ID: *").append(requestCode).append("*\n")
                    .append("🩸 Donor ID: *").append(donorCode).append("* (").append(bloodGroup).append(" · ").append(bloodComponent).append(")");
            if (donorName != null && !donorName.isBlank()) {
                reqMsg.append("\n👤 Donor: ").append(donorName);
            }
            if (donorSharedContact && requesterSharedContact) {
                reqMsg.append("\n📞 Donor Number: ").append(donorPhone);
                if (donorWaUrl != null) {
                    reqMsg.append("\n💬 Chat on WhatsApp: ").append(donorWaUrl);
                }
            }
            if (requesterPortalUrl != null) {
                reqMsg.append("\n\n🔗 *View match on Web Portal:*\n").append(requesterPortalUrl);
            }
            whatsAppService.sendWhatsAppMessage(requesterPhone, reqMsg.toString());

            StringBuilder donMsg = new StringBuilder();
            donMsg.append("🙏 *Thank you for accepting!* Your match is confirmed.\n")
                    .append("🆔 Match ID: *").append(requestCode).append("* | Donor ID: *").append(donorCode).append("*");
            if (requesterName != null && !requesterName.isBlank()) {
                donMsg.append("\n👤 Requester: ").append(requesterName);
            }
            if (patientLocation != null && !patientLocation.isBlank()) {
                donMsg.append("\n🏥 Location: ").append(patientLocation);
            }
            if (requesterSharedContact) {
                donMsg.append("\n📞 Requester Number: ").append(requesterPhone);
                if (requesterWaUrl != null) {
                    donMsg.append("\n💬 Chat on WhatsApp: ").append(requesterWaUrl);
                }
            }
            if (donorPortalUrl != null) {
                donMsg.append("\n\n🔗 *View on Web Portal:*\n").append(donorPortalUrl);
            }
            whatsAppService.sendWhatsAppMessage(donorPhone, donMsg.toString());
        } catch (Exception e) {
            log.warn("Failed to send Blood Connect acceptance handoff WhatsApp messages for {}: {}", requestCode, e.getMessage());
        }
    }

    private void triggerDonorAcceptedCall(
            String requestCode,
            String bloodGroup,
            String bloodComponent,
            String requesterPhone,
            String requesterName,
            String donorName,
            String patientLocation,
            boolean donorSharedContact) {
        if (twilioStudioCallService == null || requesterPhone == null || requesterPhone.isBlank()) {
            return;
        }
        try {
            Lang lang = Lang.EN;
            if (waSessionService != null) {
                WaSessionService.WaSession session = waSessionService.get(requesterPhone);
                if (session != null && session.language() != null) {
                    lang = session.language();
                }
            }
            twilioStudioCallService.triggerBloodDonorAcceptedCall(
                    requesterPhone, requesterName, donorName, bloodGroup, bloodComponent,
                    requestCode, donorSharedContact, patientLocation, lang);
            log.info("📞 Blood Connect donor-accepted Twilio voice call triggered for requester {} (request {})",
                    requesterPhone, requestCode);
        } catch (Exception e) {
            log.warn("Failed to trigger Blood Connect Twilio voice call for {}: {}", requestCode, e.getMessage());
        }
    }

    private String resolveAccountName(String phone) {
        try {
            if (familyUnitService != null) {
                FamilyUnitDto unit = familyUnitService.getFamilyUnit(phone);
                if (unit != null && unit.getHeadName() != null && !unit.getHeadName().isBlank()
                        && !"Primary User".equalsIgnoreCase(unit.getHeadName().trim())) {
                    return unit.getHeadName().trim();
                }
            }
        } catch (Exception ignored) {}
        return null;
    }

    private double[] resolveDefaultCoordinates() {
        try {
            List<Map<String, Object>> rows = jdbc.queryForList(
                    "SELECT latitude, longitude FROM hospitals ORDER BY id ASC LIMIT 1");
            if (!rows.isEmpty() && rows.get(0).get("latitude") instanceof Number lat
                    && rows.get(0).get("longitude") instanceof Number lon) {
                return new double[]{lat.doubleValue(), lon.doubleValue()};
            }
        } catch (Exception ignored) {}
        if (appProperties != null && appProperties.getHospitalLatitude() != null && appProperties.getHospitalLongitude() != null) {
            return new double[]{appProperties.getHospitalLatitude(), appProperties.getHospitalLongitude()};
        }
        return new double[]{FALLBACK_LAT, FALLBACK_LON};
    }

    private String resolveDefaultCity() {
        try {
            List<Map<String, Object>> rows = jdbc.queryForList(
                    "SELECT address, name FROM hospitals ORDER BY id ASC LIMIT 1");
            if (!rows.isEmpty()) {
                String address = strOrNull(rows.get(0).get("address"));
                if (address != null) return address;
                String name = strOrNull(rows.get(0).get("name"));
                if (name != null) return name;
            }
        } catch (Exception ignored) {}
        return null;
    }

    private String buildPortalUrl(String relativePath, String phone, Map<String, String> extraParams) {
        if (appProperties == null || appProperties.getFrontendUrl() == null || appProperties.getFrontendUrl().isBlank()) {
            return null;
        }
        String base = appProperties.getFrontendUrl().replaceAll("/+$", "") + relativePath;
        StringBuilder sb = new StringBuilder(base).append("?");
        boolean hasParam = false;
        if (jwtService != null && phone != null && !phone.isBlank()) {
            String token = jwtService.generatePatientToken(phone);
            sb.append("token=").append(URLEncoder.encode(token, StandardCharsets.UTF_8))
                    .append("&phone=").append(URLEncoder.encode(phone, StandardCharsets.UTF_8));
            hasParam = true;
        }
        if (extraParams != null) {
            for (Map.Entry<String, String> entry : extraParams.entrySet()) {
                if (entry.getValue() != null && !entry.getValue().isBlank()) {
                    if (hasParam) sb.append("&");
                    sb.append(URLEncoder.encode(entry.getKey(), StandardCharsets.UTF_8))
                            .append("=")
                            .append(URLEncoder.encode(entry.getValue(), StandardCharsets.UTF_8));
                    hasParam = true;
                }
            }
        }
        return sb.toString();
    }

    public static String buildWaMeUrl(String phone) {
        if (phone == null || phone.isBlank()) return null;
        String digits = phone.replaceAll("[^0-9]", "");
        if (digits.length() == 10) {
            digits = "91" + digits;
        }
        return digits.isEmpty() ? null : "https://wa.me/" + digits;
    }

    public static String formatDonorCode(long donorId) {
        return "BC-DON-" + donorId;
    }

    public static String formatRequestCode(long requestId) {
        return "BC-REQ-" + requestId;
    }

    private static double haversineKm(double lat1, double lon1, double lat2, double lon2) {
        double dLat = Math.toRadians(lat2 - lat1);
        double dLon = Math.toRadians(lon2 - lon1);
        double a = Math.pow(Math.sin(dLat / 2.0), 2.0)
                + Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2))
                * Math.pow(Math.sin(dLon / 2.0), 2.0);
        return 6371.0 * 2.0 * Math.asin(Math.sqrt(Math.min(1.0, a)));
    }

    private static String normalizeSource(String source) {
        if (source == null || source.isBlank()) return "WEB";
        String up = source.trim().toUpperCase(Locale.ROOT);
        return switch (up) {
            case "WHATSAPP", "OTP_PORTAL", "HEALTH_RECORD", "WEB" -> up;
            default -> "WEB";
        };
    }

    private static String normalizeUrgency(String urgency) {
        if (urgency == null || urgency.isBlank()) return "NORMAL";
        String up = urgency.trim().toUpperCase(Locale.ROOT);
        return switch (up) {
            case "CRITICAL", "URGENT", "HIGH", "EMERGENCY" -> up;
            default -> "NORMAL";
        };
    }

    private static String cleanOptional(String val, int maxLen) {
        if (val == null || val.isBlank()) return null;
        String trimmed = val.trim();
        return trimmed.length() > maxLen ? trimmed.substring(0, maxLen) : trimmed;
    }

    private static String strOrNull(Object val) {
        if (val == null) return null;
        String s = String.valueOf(val).trim();
        return s.isEmpty() ? null : s;
    }

    private static Double numToDouble(Object val) {
        return (val instanceof Number n) ? n.doubleValue() : null;
    }

    private String normalizePhone(String rawPhone) {
        String phone = PhoneNormalizer.normalize(rawPhone);
        if (phone == null || phone.isBlank()) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "A verified patient phone is required.");
        }
        return phone;
    }

    private String normalizeBloodGroup(String rawBloodGroup) {
        String value = rawBloodGroup == null ? "" : rawBloodGroup.trim().toUpperCase(Locale.ROOT);
        if (!BLOOD_GROUP.matcher(value).matches()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose a valid blood group.");
        }
        return value;
    }

    private static String timestampString(Timestamp timestamp) {
        return timestamp == null ? null : timestamp.toInstant().toString();
    }
}
