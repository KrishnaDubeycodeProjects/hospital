package com.qdischarge.clinicqueue.asha.controller;

import com.qdischarge.clinicqueue.asha.dto.AshaWorkerDto;
import com.qdischarge.clinicqueue.asha.service.AshaWorkerService;
import com.qdischarge.clinicqueue.asha.service.BroadcastService;
import com.qdischarge.clinicqueue.asha.service.ChoReferralService;
import com.qdischarge.clinicqueue.security.CurrentUser;
import com.qdischarge.clinicqueue.security.JwtService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.TimeUnit;

/**
 * NHM broadcasts, CHO initiatives & audio voice instructions.
 *
 * <ul>
 *   <li>{@code POST /api/asha/cho/broadcasts} — send a broadcast / initiative (optional dates, buildings, assigned ASHAs)</li>
 *   <li>{@code GET  /api/asha/cho/broadcasts} — sender's sent items with read / done counts</li>
 *   <li>{@code GET  /api/asha/cho/buildings} — distinct urban buildings in CHO's sector</li>
 *   <li>{@code POST /api/asha/cho/broadcasts/{id}/audio} — attach voice note (base64 audio, &le; 2 MB)</li>
 *   <li>{@code GET  /api/asha/broadcasts/{id}/audio} — download voice note for authorized sender/worker</li>
 *   <li>{@code POST /api/asha/cho/broadcasts/{id}/withdraw} — soft-delete own broadcast</li>
 *   <li>{@code GET  /api/asha/broadcasts/inbox} — worker's inbox (filtered by audience, sector & assignment)</li>
 *   <li>{@code POST /api/asha/broadcasts/{id}/ack} — worker marks read / done (idempotent)</li>
 * </ul>
 */
@RestController
@RequestMapping("/api/asha")
@RequiredArgsConstructor
public class BroadcastController {

    private static final Set<String> ALLOWED_AUDIO_MIME = Set.of(
            "audio/webm", "audio/mp4", "audio/m4a", "audio/x-m4a",
            "audio/mpeg", "audio/ogg", "audio/wav", "audio/x-wav", "audio/aac", "audio/3gpp"
    );

    private final BroadcastService broadcastService;
    private final ChoReferralService choReferralService;
    private final AshaWorkerService ashaWorkerService;
    private final CurrentUser currentUser;

    private ResponseEntity<Map<String, Object>> error(HttpStatus status, String code) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("success", false);
        body.put("error", code);
        return ResponseEntity.status(status).body(body);
    }

    private static String trimmed(Object o) {
        return o == null ? "" : o.toString().trim();
    }

    private static List<String> stringList(Object raw) {
        if (!(raw instanceof List<?> list)) return List.of();
        List<String> out = new ArrayList<>();
        for (Object item : list) {
            String s = trimmed(item);
            if (!s.isEmpty() && !out.contains(s)) out.add(s);
        }
        return out;
    }

    private static List<String> phoneList(Object raw) {
        if (!(raw instanceof List<?> list)) return List.of();
        List<String> out = new ArrayList<>();
        for (Object item : list) {
            String p = BroadcastService.lastTenDigits(trimmed(item));
            if (p.length() == 10 && !out.contains(p)) out.add(p);
        }
        return out;
    }

    @PostMapping("/cho/broadcasts")
    public ResponseEntity<Map<String, Object>> create(@RequestBody Map<String, Object> body) {
        JwtService.DecodedToken caller = currentUser.get();
        if (caller == null) return error(HttpStatus.UNAUTHORIZED, "UNIDENTIFIED_CALLER");
        boolean admin = JwtService.ADMIN_ROLE.equals(caller.role());

        String title = trimmed(body.get("title"));
        String message = trimmed(body.get("message"));
        String priority = trimmed(body.get("priority")).toUpperCase(Locale.ROOT);
        String audience = trimmed(body.get("audience")).toUpperCase(Locale.ROOT);
        String initiativeType = trimmed(body.get("initiativeType")).toUpperCase(Locale.ROOT);
        if (priority.isEmpty()) priority = "NORMAL";
        if (audience.isEmpty()) audience = "ALL";
        if (initiativeType.isEmpty()) initiativeType = "BROADCAST";
        if (title.isEmpty() || message.isEmpty()) return error(HttpStatus.BAD_REQUEST, "TITLE_AND_MESSAGE_REQUIRED");
        if (title.length() > 120 || message.length() > 2000) return error(HttpStatus.BAD_REQUEST, "TOO_LONG");
        if (!BroadcastService.PRIORITIES.contains(priority) || !BroadcastService.AUDIENCES.contains(audience)) {
            return error(HttpStatus.BAD_REQUEST, "INVALID_PRIORITY_OR_AUDIENCE");
        }
        if (!BroadcastService.INITIATIVE_TYPES.contains(initiativeType)) {
            return error(HttpStatus.BAD_REQUEST, "INVALID_INITIATIVE_TYPE");
        }

        LocalDate due = null;
        String dueRaw = trimmed(body.get("dueDate"));
        if (!dueRaw.isEmpty()) {
            try {
                due = LocalDate.parse(dueRaw);
            } catch (DateTimeParseException e) {
                return error(HttpStatus.BAD_REQUEST, "INVALID_DUE_DATE");
            }
        }
        LocalDate startDate = null;
        String startRaw = trimmed(body.get("startDate"));
        if (!startRaw.isEmpty()) {
            try {
                startDate = LocalDate.parse(startRaw);
            } catch (DateTimeParseException e) {
                return error(HttpStatus.BAD_REQUEST, "INVALID_DATE_RANGE");
            }
        }
        LocalDate endDate = null;
        String endRaw = trimmed(body.get("endDate"));
        if (!endRaw.isEmpty()) {
            try {
                endDate = LocalDate.parse(endRaw);
            } catch (DateTimeParseException e) {
                return error(HttpStatus.BAD_REQUEST, "INVALID_DATE_RANGE");
            }
        }
        if (startDate != null && endDate != null && endDate.isBefore(startDate)) {
            return error(HttpStatus.BAD_REQUEST, "INVALID_DATE_RANGE");
        }

        List<String> targetBuildings = stringList(body.get("targetBuildings"));
        List<String> assignedAshas = phoneList(body.get("assignedAshas"));

        String senderPhone;
        String senderName = null;
        if (admin) {
            senderPhone = caller.subject();
        } else {
            senderPhone = currentUser.getChoPhone();
            if (senderPhone == null || senderPhone.isBlank()) return error(HttpStatus.UNAUTHORIZED, "UNIDENTIFIED_CALLER");
            if (choReferralService.sectorSize(senderPhone) == 0) return error(HttpStatus.FORBIDDEN, "NO_SECTOR");
            for (String a : assignedAshas) {
                if (!choReferralService.isAshaInSector(senderPhone, a)) {
                    return error(HttpStatus.FORBIDDEN, "WORKER_OUTSIDE_SECTOR");
                }
            }
            senderName = ashaWorkerService.getProfileForMe(senderPhone, JwtService.CHO_ROLE).map(AshaWorkerDto::getName).orElse(null);
        }

        int id = broadcastService.create(senderPhone, admin ? "ADMIN" : "CHO", senderName,
                new BroadcastService.NewBroadcast(title, message, priority, audience, due,
                        initiativeType, startDate, endDate, targetBuildings, assignedAshas));
        Map<String, Object> res = new LinkedHashMap<>();
        res.put("success", true);
        res.put("id", id);
        return ResponseEntity.status(HttpStatus.CREATED).body(res);
    }

    @GetMapping("/cho/broadcasts")
    public ResponseEntity<?> sent() {
        JwtService.DecodedToken caller = currentUser.get();
        if (caller == null) return error(HttpStatus.UNAUTHORIZED, "UNIDENTIFIED_CALLER");
        String sender = JwtService.ADMIN_ROLE.equals(caller.role()) ? caller.subject() : currentUser.getChoPhone();
        if (sender == null || sender.isBlank()) return error(HttpStatus.UNAUTHORIZED, "UNIDENTIFIED_CALLER");
        return ResponseEntity.ok(broadcastService.sent(sender));
    }

    @GetMapping("/cho/buildings")
    public ResponseEntity<?> buildings() {
        JwtService.DecodedToken caller = currentUser.get();
        if (caller == null) return error(HttpStatus.UNAUTHORIZED, "UNIDENTIFIED_CALLER");
        String cho = JwtService.ADMIN_ROLE.equals(caller.role()) ? caller.subject() : currentUser.getChoPhone();
        if (cho == null || cho.isBlank()) return error(HttpStatus.UNAUTHORIZED, "UNIDENTIFIED_CALLER");
        if (!JwtService.ADMIN_ROLE.equals(caller.role()) && choReferralService.sectorSize(cho) == 0) {
            return error(HttpStatus.FORBIDDEN, "NO_SECTOR");
        }
        return ResponseEntity.ok(broadcastService.listSectorBuildings(cho));
    }

    @PostMapping("/cho/broadcasts/{id}/audio")
    public ResponseEntity<Map<String, Object>> uploadAudio(@PathVariable int id, @RequestBody Map<String, Object> body) {
        JwtService.DecodedToken caller = currentUser.get();
        if (caller == null) return error(HttpStatus.UNAUTHORIZED, "UNIDENTIFIED_CALLER");
        String sender = JwtService.ADMIN_ROLE.equals(caller.role()) ? caller.subject() : currentUser.getChoPhone();
        if (sender == null || sender.isBlank()) return error(HttpStatus.UNAUTHORIZED, "UNIDENTIFIED_CALLER");

        String rawB64 = trimmed(body.get("base64Audio"));
        if (rawB64.isEmpty()) return error(HttpStatus.BAD_REQUEST, "AUDIO_REQUIRED");
        int comma = rawB64.indexOf(',');
        if (rawB64.startsWith("data:") && comma > 0) {
            rawB64 = rawB64.substring(comma + 1);
        }

        byte[] bytes;
        try {
            bytes = Base64.getDecoder().decode(rawB64);
        } catch (IllegalArgumentException e) {
            return error(HttpStatus.BAD_REQUEST, "INVALID_BASE64_AUDIO");
        }
        if (bytes.length == 0 || bytes.length > BroadcastService.MAX_AUDIO_BYTES) {
            return error(HttpStatus.BAD_REQUEST, "AUDIO_TOO_LARGE");
        }

        String rawMime = trimmed(body.get("contentType")).toLowerCase(Locale.ROOT);
        int semi = rawMime.indexOf(';');
        String baseMime = semi > 0 ? rawMime.substring(0, semi).trim() : rawMime;
        if (baseMime.isEmpty()) baseMime = "audio/mp4";
        if (!ALLOWED_AUDIO_MIME.contains(baseMime)) {
            return error(HttpStatus.BAD_REQUEST, "UNSUPPORTED_AUDIO_TYPE");
        }

        Integer durationSec = null;
        if (body.get("durationSec") instanceof Number num) {
            int d = num.intValue();
            if (d >= 0 && d <= 600) durationSec = d;
        }

        if (!broadcastService.saveAudio(id, sender, baseMime, bytes, durationSec)) {
            return error(HttpStatus.NOT_FOUND, "NOT_FOUND");
        }
        return ResponseEntity.ok(Map.of("success", true, "broadcastId", id, "fileSize", bytes.length));
    }

    @GetMapping("/broadcasts/{id}/audio")
    public ResponseEntity<?> downloadAudio(@PathVariable int id) {
        JwtService.DecodedToken caller = currentUser.get();
        if (caller == null) return error(HttpStatus.UNAUTHORIZED, "UNIDENTIFIED_CALLER");
        String role = caller.role();
        boolean allowed = false;
        if (JwtService.ADMIN_ROLE.equals(role)) {
            allowed = broadcastService.isSender(id, caller.subject());
        } else if (JwtService.CHO_ROLE.equals(role)) {
            String cho = currentUser.getChoPhone();
            allowed = cho != null && broadcastService.isSender(id, cho);
        } else if (JwtService.ASHA_ROLE.equals(role) || JwtService.ANM_ROLE.equals(role)) {
            String phone = currentUser.getAshaPhone();
            allowed = phone != null && broadcastService.isAddressedTo(id, phone, role);
        }
        if (!allowed) return error(HttpStatus.NOT_FOUND, "NOT_FOUND");

        Optional<BroadcastService.AudioBlob> blob = broadcastService.getAudio(id);
        if (blob.isEmpty()) return error(HttpStatus.NOT_FOUND, "AUDIO_NOT_FOUND");

        MediaType mt;
        try {
            mt = MediaType.parseMediaType(blob.get().contentType());
        } catch (Exception e) {
            mt = MediaType.APPLICATION_OCTET_STREAM;
        }
        return ResponseEntity.ok()
                .contentType(mt)
                .cacheControl(CacheControl.maxAge(1, TimeUnit.HOURS).cachePrivate())
                .header(HttpHeaders.CONTENT_LENGTH, String.valueOf(blob.get().data().length))
                .body(blob.get().data());
    }

    @PostMapping("/cho/broadcasts/{id}/withdraw")
    public ResponseEntity<Map<String, Object>> withdraw(@PathVariable int id) {
        JwtService.DecodedToken caller = currentUser.get();
        if (caller == null) return error(HttpStatus.UNAUTHORIZED, "UNIDENTIFIED_CALLER");
        String sender = JwtService.ADMIN_ROLE.equals(caller.role()) ? caller.subject() : currentUser.getChoPhone();
        if (sender == null || sender.isBlank()) return error(HttpStatus.UNAUTHORIZED, "UNIDENTIFIED_CALLER");
        if (!broadcastService.withdraw(id, sender)) return error(HttpStatus.NOT_FOUND, "NOT_FOUND");
        return ResponseEntity.ok(Map.of("success", true));
    }

    /** ASHA / ANM caller's phone + role, or null when the caller is not a field worker. */
    private String[] workerIdentity() {
        JwtService.DecodedToken caller = currentUser.get();
        if (caller == null) return null;
        String role = caller.role();
        if (!JwtService.ASHA_ROLE.equals(role) && !JwtService.ANM_ROLE.equals(role)) return null;
        String phone = currentUser.getAshaPhone();
        return phone == null || phone.isBlank() ? null : new String[] {phone, role};
    }

    @GetMapping("/broadcasts/inbox")
    public ResponseEntity<?> inbox() {
        String[] who = workerIdentity();
        if (who == null) return error(HttpStatus.FORBIDDEN, "WORKERS_ONLY");
        return ResponseEntity.ok(broadcastService.inbox(who[0], who[1]));
    }

    @PostMapping("/broadcasts/{id}/ack")
    public ResponseEntity<Map<String, Object>> ack(@PathVariable int id, @RequestBody(required = false) Map<String, Object> body) {
        String[] who = workerIdentity();
        if (who == null) return error(HttpStatus.FORBIDDEN, "WORKERS_ONLY");
        if (!broadcastService.isAddressedTo(id, who[0], who[1])) return error(HttpStatus.NOT_FOUND, "NOT_FOUND");
        boolean done = body != null && Boolean.TRUE.equals(body.get("done"));
        broadcastService.acknowledge(id, who[0], done);
        return ResponseEntity.ok(Map.of("success", true));
    }
}
