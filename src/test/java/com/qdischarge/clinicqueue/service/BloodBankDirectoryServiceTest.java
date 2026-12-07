package com.qdischarge.clinicqueue.service;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class BloodBankDirectoryServiceTest {

    private final BloodBankDirectoryService service = new BloodBankDirectoryService();

    @Test
    void loadsFullBloodBanksCsvDataset() {
        assertEquals(2823, service.totalCount());
    }

    @Test
    void resolvesCityAndPincodeCoordinates() {
        var portBlair = service.resolveAreaCoordinates("Port Blair");
        assertTrue(portBlair.isPresent());
        assertEquals(11.6, portBlair.get().latitude(), 0.5);

        var pin = service.resolveAreaCoordinates("744104");
        assertTrue(pin.isPresent());
        assertTrue(pin.get().label().contains("744104") || pin.get().label().contains("Port Blair"));
    }

    @Test
    void filtersNearbyBloodBanksAcross1Km10Km100Km() {
        // Coordinates near Port Blair G.B. Pant Hospital (11.675442, 92.747338)
        var within1 = service.findNearby(11.675, 92.747, 1.0, "Whole Blood", null);
        var within10 = service.findNearby(11.675, 92.747, 10.0, "Whole Blood", null);
        var within100 = service.findNearby(11.675, 92.747, 100.0, "Whole Blood", null);

        assertFalse(within1.isEmpty());
        assertTrue(within10.size() >= within1.size());
        assertTrue(within100.size() >= within10.size());
        assertTrue(within1.stream().allMatch(b -> b.distanceKm() != null && b.distanceKm() <= 1.0));
        assertTrue(within1.get(0).name().toLowerCase().contains("pant"));
    }
}
