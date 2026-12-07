package com.qdischarge.clinicqueue.service;

import com.qdischarge.clinicqueue.util.PhoneNormalizer;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.sql.Timestamp;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

@Service
@RequiredArgsConstructor
public class BloodConnectService {

    private static final Pattern BLOOD_GROUP = Pattern.compile("^(AB|A|B|O)[+-]$");
    private final JdbcTemplate jdbc;

    public record DonorProfile(
            String bloodGroup,
            String availabilityStatus,
            String verificationStatus,
            String lastConfirmedAt
    ) {}

    public record DonorMatch(
            long donorId,
            String bloodGroup,
            double distanceKm,
            String verificationStatus,
            String lastConfirmedAt
    ) {}

    public record IncomingRequest(
            long requestId,
            String bloodGroup,
            String bloodComponent,
            String status,
            String requesterPhone,
            String createdAt
    ) {}

    public record OutgoingRequest(
            long requestId,
            long donorId,
            String bloodGroup,
            String bloodComponent,
            String status,
            String donorPhone,
            String createdAt
    ) {}

    @Transactional
    public DonorProfile register(String rawPhone, String rawBloodGroup, double latitude, double longitude) {
        String phone = normalizePhone(rawPhone);
        String bloodGroup = normalizeBloodGroup(rawBloodGroup);

        if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "A valid location is required.");
        }

        // Keep only an approximate location. The UI explains this before consent is collected.
        double approximateLatitude = Math.round(latitude * 1000.0) / 1000.0;
        double approximateLongitude = Math.round(longitude * 1000.0) / 1000.0;

        jdbc.update("""
                INSERT INTO blood_donors
                    (phone, blood_group, latitude, longitude, availability_status,
                     notification_consent, location_consent, notification_consent_at,
                     location_consent_at, consent_version, group_verification_status,
                     last_confirmed_at, created_at, updated_at)
                VALUES (?, ?, ?, ?, 'AVAILABLE', TRUE, TRUE, NOW(), NOW(), 'blood-connect-v1',
                        'SELF_REPORTED', NOW(), NOW(), NOW())
                ON CONFLICT (phone) DO UPDATE SET
                    blood_group = EXCLUDED.blood_group,
                    latitude = EXCLUDED.latitude,
                    longitude = EXCLUDED.longitude,
                    notification_consent = TRUE,
                    location_consent = TRUE,
                    notification_consent_at = NOW(),
                    location_consent_at = NOW(),
                    consent_version = 'blood-connect-v1',
                    last_confirmed_at = NOW(),
                    updated_at = NOW()
                """, phone, bloodGroup, approximateLatitude, approximateLongitude);

        return findProfile(phone);
    }

    public DonorProfile findProfile(String rawPhone) {
        String phone = normalizePhone(rawPhone);
        List<DonorProfile> rows = jdbc.query("""
                SELECT blood_group, availability_status, group_verification_status, last_confirmed_at
                FROM blood_donors
                WHERE phone = ?
                """, (rs, rowNum) -> new DonorProfile(
                rs.getString("blood_group"),
                rs.getString("availability_status"),
                rs.getString("group_verification_status"),
                timestampString(rs.getTimestamp("last_confirmed_at"))
        ), phone);
        return rows.isEmpty() ? null : rows.get(0);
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
                || radiusKm < 1 || radiusKm > 100) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Search location or radius is invalid.");
        }

        return jdbc.query("""
                WITH candidate_donors AS (
                    SELECT id, blood_group, group_verification_status, last_confirmed_at,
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
                SELECT id, blood_group, distance_km, group_verification_status, last_confirmed_at
                FROM candidate_donors
                WHERE distance_km <= ?
                ORDER BY distance_km ASC
                LIMIT 50
                """, (rs, rowNum) -> new DonorMatch(
                rs.getLong("id"),
                rs.getString("blood_group"),
                Math.round(rs.getDouble("distance_km") * 10.0) / 10.0,
                rs.getString("group_verification_status"),
                timestampString(rs.getTimestamp("last_confirmed_at"))
        ), latitude, latitude, longitude, bloodGroup, requesterPhone, radiusKm);
    }

    @Transactional
    public long createContactRequest(String rawRequesterPhone, long donorId,
                                     String bloodComponent, boolean shareRequesterContact) {
        String requesterPhone = normalizePhone(rawRequesterPhone);
        if (bloodComponent == null || bloodComponent.isBlank() || bloodComponent.length() > 80) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose a valid blood component.");
        }

        List<String> donorPhones = jdbc.query("""
                SELECT phone FROM blood_donors
                WHERE id = ? AND availability_status = 'AVAILABLE'
                  AND notification_consent = TRUE AND location_consent = TRUE
                """, (rs, rowNum) -> rs.getString("phone"), donorId);
        if (donorPhones.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "This donor is no longer available.");
        }
        if (requesterPhone.equals(donorPhones.get(0))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "You cannot request yourself.");
        }

        Integer pending = jdbc.queryForObject("""
                SELECT COUNT(*)::int FROM blood_donor_contact_requests
                WHERE donor_id = ? AND requester_phone = ? AND status = 'PENDING'
                """, Integer.class, donorId, requesterPhone);
        if (pending != null && pending > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "A contact request is already pending.");
        }

        Long requestId = jdbc.queryForObject("""
                INSERT INTO blood_donor_contact_requests
                    (donor_id, requester_phone, blood_component, share_requester_contact, status, created_at)
                VALUES (?, ?, ?, ?, 'PENDING', NOW())
                RETURNING id
                """, Long.class, donorId, requesterPhone, bloodComponent.trim(), shareRequesterContact);
        return requestId == null ? 0L : requestId;
    }

    public List<IncomingRequest> getIncomingRequests(String rawDonorPhone) {
        String donorPhone = normalizePhone(rawDonorPhone);
        return jdbc.query("""
                SELECT r.id, d.blood_group, r.blood_component, r.status,
                       CASE WHEN r.share_requester_contact THEN r.requester_phone ELSE NULL END AS requester_phone,
                       r.created_at
                FROM blood_donor_contact_requests r
                JOIN blood_donors d ON d.id = r.donor_id
                WHERE d.phone = ? AND r.status = 'PENDING'
                ORDER BY r.created_at DESC
                LIMIT 50
                """, (rs, rowNum) -> new IncomingRequest(
                rs.getLong("id"),
                rs.getString("blood_group"),
                rs.getString("blood_component"),
                rs.getString("status"),
                rs.getString("requester_phone"),
                timestampString(rs.getTimestamp("created_at"))
        ), donorPhone);
    }

    public List<OutgoingRequest> getOutgoingRequests(String rawRequesterPhone) {
        String requesterPhone = normalizePhone(rawRequesterPhone);
        return jdbc.query("""
                SELECT r.id, d.id AS donor_id, d.blood_group, r.blood_component, r.status,
                       CASE WHEN r.status = 'ACCEPTED' AND r.share_contact AND r.share_requester_contact
                            THEN d.phone ELSE NULL END AS donor_phone,
                       r.created_at
                FROM blood_donor_contact_requests r
                JOIN blood_donors d ON d.id = r.donor_id
                WHERE r.requester_phone = ?
                ORDER BY r.created_at DESC
                LIMIT 50
                """, (rs, rowNum) -> new OutgoingRequest(
                rs.getLong("id"),
                rs.getLong("donor_id"),
                rs.getString("blood_group"),
                rs.getString("blood_component"),
                rs.getString("status"),
                rs.getString("donor_phone"),
                timestampString(rs.getTimestamp("created_at"))
        ), requesterPhone);
    }

    @Transactional
    public void respondToRequest(String rawDonorPhone, long requestId, String status, boolean shareContact) {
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
