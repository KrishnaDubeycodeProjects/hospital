package com.qdischarge.clinicqueue.service;

import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * In-memory directory backed by the bundled India Blood Banks CSV dataset (2,823 blood banks).
 * Replaces external EkaCare blood-bank lookup with deterministic distance search (1 km / 10 km / 100 km)
 * and pincode/city/district coordinate resolution.
 */
@Service
@Slf4j
public class BloodBankDirectoryService {

    private static final String DATASET_RESOURCE = "/data/blood_banks.csv";
    private static final Pattern PINCODE_PATTERN = Pattern.compile("\\b([1-9][0-9]{5})\\b");

    public record AreaPoint(double latitude, double longitude, String label) {}

    public record BloodBankEntry(
            long id,
            String name,
            String state,
            String district,
            String city,
            String address,
            String pincode,
            String contact,
            String mobile,
            String helpline,
            String email,
            String website,
            String category,
            boolean componentAvailable,
            boolean apheresis,
            String serviceTime,
            Double latitude,
            Double longitude
    ) {
        public String preferredPhone() {
            if (isUseful(mobile)) return mobile;
            if (isUseful(contact)) return contact;
            if (isUseful(helpline)) return helpline;
            return "";
        }

        private static boolean isUseful(String value) {
            return value != null && !value.isBlank()
                    && !"N/A".equalsIgnoreCase(value.trim())
                    && !"NA".equalsIgnoreCase(value.trim())
                    && !"-".equals(value.trim());
        }
    }

    public record BloodBankMatch(
            long id,
            String name,
            String category,
            String city,
            String district,
            String state,
            String address,
            String pincode,
            String phone,
            String helpline,
            String serviceTime,
            boolean componentAvailable,
            boolean apheresis,
            Double distanceKm
    ) {}

    private volatile List<BloodBankEntry> entries;

    public int totalCount() {
        return getEntries().size();
    }

    public Optional<AreaPoint> resolveAreaCoordinates(String rawQuery) {
        if (rawQuery == null || rawQuery.isBlank()) {
            return Optional.empty();
        }
        String q = rawQuery.trim().toLowerCase(Locale.ROOT);
        List<BloodBankEntry> all = getEntries();

        Matcher pinMatcher = PINCODE_PATTERN.matcher(q);
        if (pinMatcher.find()) {
            String pin = pinMatcher.group(1);
            List<BloodBankEntry> pinMatches = all.stream()
                    .filter(e -> e.latitude() != null && e.longitude() != null && pin.equals(e.pincode()))
                    .toList();
            if (!pinMatches.isEmpty()) {
                return Optional.of(centroid(pinMatches, pinMatches.get(0).city().isBlank() ? pin : pinMatches.get(0).city() + " (" + pin + ")"));
            }
            // Fallback to first 3 digits of pincode (postal sorting district) if exact PIN has no coords
            String pinPrefix = pin.substring(0, 3);
            List<BloodBankEntry> regionMatches = all.stream()
                    .filter(e -> e.latitude() != null && e.longitude() != null && e.pincode().startsWith(pinPrefix))
                    .toList();
            if (!regionMatches.isEmpty()) {
                return Optional.of(centroid(regionMatches, pin));
            }
        }

        // Exact city, then exact district, then partial city/district/address/state
        List<BloodBankEntry> matched = all.stream()
                .filter(e -> e.latitude() != null && e.longitude() != null && e.city().equalsIgnoreCase(q))
                .toList();
        if (matched.isEmpty()) {
            matched = all.stream()
                    .filter(e -> e.latitude() != null && e.longitude() != null && e.district().equalsIgnoreCase(q))
                    .toList();
        }
        if (matched.isEmpty()) {
            matched = all.stream()
                    .filter(e -> e.latitude() != null && e.longitude() != null
                            && (e.city().toLowerCase(Locale.ROOT).contains(q)
                            || e.district().toLowerCase(Locale.ROOT).contains(q)))
                    .toList();
        }
        if (matched.isEmpty()) {
            matched = all.stream()
                    .filter(e -> e.latitude() != null && e.longitude() != null
                            && (e.name().toLowerCase(Locale.ROOT).contains(q)
                            || e.address().toLowerCase(Locale.ROOT).contains(q)
                            || e.state().toLowerCase(Locale.ROOT).contains(q)))
                    .toList();
        }
        if (matched.isEmpty()) {
            return Optional.empty();
        }
        String label = !matched.get(0).city().isBlank() ? matched.get(0).city()
                : (!matched.get(0).district().isBlank() ? matched.get(0).district() : rawQuery.trim());
        return Optional.of(centroid(matched, label));
    }

    public List<BloodBankMatch> findNearby(Double latitude, Double longitude, double radiusKm,
                                           String component, String areaHint) {
        double effectiveRadius = Math.max(1.0, Math.min(radiusKm <= 0 ? 10.0 : radiusKm, 250.0));
        List<BloodBankEntry> all = getEntries();
        List<BloodBankMatch> geoMatches = new ArrayList<>();

        if (latitude != null && longitude != null) {
            for (BloodBankEntry e : all) {
                if (e.latitude() == null || e.longitude() == null) {
                    continue;
                }
                double dist = haversineKm(latitude, longitude, e.latitude(), e.longitude());
                if (dist <= effectiveRadius) {
                    double rounded = Math.round(dist * 10.0) / 10.0;
                    geoMatches.add(toMatch(e, rounded));
                }
            }
            boolean needsComponent = component != null
                    && !component.isBlank()
                    && !"Whole Blood".equalsIgnoreCase(component.trim())
                    && !"All".equalsIgnoreCase(component.trim());
            geoMatches.sort(Comparator.comparingDouble((BloodBankMatch m) -> m.distanceKm() != null ? m.distanceKm() : 9999.0)
                    .thenComparing(m -> needsComponent && !m.componentAvailable() ? 1 : 0));
        }

        // If user supplied a city/PIN hint and no geocoded rows matched (or few rows exist with 0,0 coords),
        // append exact text-matched entries lacking GPS coordinates cleanly at the end.
        if (areaHint != null && !areaHint.isBlank() && geoMatches.size() < 15) {
            String q = areaHint.trim().toLowerCase(Locale.ROOT);
            for (BloodBankEntry e : all) {
                if (e.latitude() != null && e.longitude() != null) {
                    continue;
                }
                if (q.equals(e.pincode().toLowerCase(Locale.ROOT))
                        || e.city().toLowerCase(Locale.ROOT).contains(q)
                        || e.district().toLowerCase(Locale.ROOT).contains(q)
                        || e.name().toLowerCase(Locale.ROOT).contains(q)) {
                    geoMatches.add(toMatch(e, null));
                    if (geoMatches.size() >= 30) break;
                }
            }
        }

        return geoMatches.size() > 100 ? geoMatches.subList(0, 100) : geoMatches;
    }

    private BloodBankMatch toMatch(BloodBankEntry e, Double distanceKm) {
        return new BloodBankMatch(
                e.id(),
                e.name(),
                e.category().isBlank() ? "Registered" : e.category(),
                e.city(),
                e.district(),
                e.state(),
                e.address(),
                e.pincode(),
                e.preferredPhone(),
                BloodBankEntry.isUseful(e.helpline()) ? e.helpline() : "",
                e.serviceTime(),
                e.componentAvailable(),
                e.apheresis(),
                distanceKm
        );
    }

    private AreaPoint centroid(List<BloodBankEntry> list, String label) {
        double sumLat = 0;
        double sumLon = 0;
        for (BloodBankEntry e : list) {
            sumLat += e.latitude();
            sumLon += e.longitude();
        }
        return new AreaPoint(
                Math.round((sumLat / list.size()) * 10000.0) / 10000.0,
                Math.round((sumLon / list.size()) * 10000.0) / 10000.0,
                label
        );
    }

    private List<BloodBankEntry> getEntries() {
        List<BloodBankEntry> cached = entries;
        if (cached != null) {
            return cached;
        }
        synchronized (this) {
            if (entries == null) {
                entries = loadFromCsv();
            }
            return entries;
        }
    }

    private List<BloodBankEntry> loadFromCsv() {
        List<BloodBankEntry> loaded = new ArrayList<>(3000);
        try (InputStream is = BloodBankDirectoryService.class.getResourceAsStream(DATASET_RESOURCE)) {
            if (is == null) {
                log.warn("Blood bank directory resource not found: {}", DATASET_RESOURCE);
                return List.of();
            }
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
                String headerLine = reader.readLine();
                if (headerLine == null) {
                    return List.of();
                }
                String line;
                while ((line = reader.readLine()) != null) {
                    if (line.isBlank()) continue;
                    List<String> cols = parseCsvLine(line);
                    if (cols.size() < 18) continue;
                    long id = parseLongOrDefault(cols.get(0), loaded.size() + 1L);
                    Double lat = parseDoubleOrNull(cols.get(16));
                    Double lon = parseDoubleOrNull(cols.get(17));
                    loaded.add(new BloodBankEntry(
                            id,
                            cols.get(1).trim(),
                            cols.get(2).trim(),
                            cols.get(3).trim(),
                            cols.get(4).trim(),
                            cols.get(5).trim(),
                            cols.get(6).trim(),
                            cols.get(7).trim(),
                            cols.get(8).trim(),
                            cols.get(9).trim(),
                            cols.get(10).trim(),
                            cols.get(11).trim(),
                            cols.get(12).trim(),
                            "YES".equalsIgnoreCase(cols.get(13).trim()),
                            "YES".equalsIgnoreCase(cols.get(14).trim()),
                            cols.get(15).trim(),
                            lat,
                            lon
                    ));
                }
            }
            log.info("Loaded {} verified blood banks from {}", loaded.size(), DATASET_RESOURCE);
        } catch (Exception e) {
            log.error("Failed loading blood bank CSV: {}", e.getMessage(), e);
        }
        return List.copyOf(loaded);
    }

    private static List<String> parseCsvLine(String line) {
        List<String> result = new ArrayList<>(18);
        StringBuilder current = new StringBuilder();
        boolean inQuotes = false;
        for (int i = 0; i < line.length(); i++) {
            char ch = line.charAt(i);
            if (ch == '"') {
                if (inQuotes && i + 1 < line.length() && line.charAt(i + 1) == '"') {
                    current.append('"');
                    i++;
                } else {
                    inQuotes = !inQuotes;
                }
            } else if (ch == ',' && !inQuotes) {
                result.add(current.toString());
                current.setLength(0);
            } else {
                current.append(ch);
            }
        }
        result.add(current.toString());
        return result;
    }

    private static long parseLongOrDefault(String s, long fallback) {
        try {
            return Long.parseLong(s.trim());
        } catch (Exception e) {
            return fallback;
        }
    }

    private static Double parseDoubleOrNull(String s) {
        if (s == null || s.isBlank()) return null;
        try {
            double val = Double.parseDouble(s.trim());
            return (val >= -180 && val <= 180) ? val : null;
        } catch (Exception e) {
            return null;
        }
    }

    private static double haversineKm(double lat1, double lon1, double lat2, double lon2) {
        double dLat = Math.toRadians(lat2 - lat1);
        double dLon = Math.toRadians(lon2 - lon1);
        double a = Math.pow(Math.sin(dLat / 2.0), 2.0)
                + Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2))
                * Math.pow(Math.sin(dLon / 2.0), 2.0);
        return 6371.0 * 2.0 * Math.asin(Math.sqrt(Math.min(1.0, a)));
    }
}
