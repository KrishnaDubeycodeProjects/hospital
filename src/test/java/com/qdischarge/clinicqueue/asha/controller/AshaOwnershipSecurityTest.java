package com.qdischarge.clinicqueue.asha.controller;

import com.qdischarge.clinicqueue.asha.dto.FamilyDetailDto;
import com.qdischarge.clinicqueue.asha.dto.SurveyResponseDto;
import com.qdischarge.clinicqueue.asha.service.AnmService;
import com.qdischarge.clinicqueue.asha.service.AshaWorkerService;
import com.qdischarge.clinicqueue.asha.service.ChoReferralService;
import com.qdischarge.clinicqueue.asha.service.FollowUpService;
import com.qdischarge.clinicqueue.asha.service.SurveyService;
import com.qdischarge.clinicqueue.security.CurrentUser;
import com.qdischarge.clinicqueue.security.JwtService;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class AshaOwnershipSecurityTest {

    @Test
    void crossAshaFamilyAccessIsRejectedWith403() {
        AshaWorkerService workerService = mock(AshaWorkerService.class);
        ChoReferralService choService = mock(ChoReferralService.class);
        CurrentUser currentUser = mock(CurrentUser.class);

        when(currentUser.get()).thenReturn(new JwtService.DecodedToken("+919876543210", "ASHA", null));
        when(currentUser.requireAshaPhone()).thenReturn("+919876543210");
        when(workerService.getFamilyOwnerPhone(42)).thenReturn(Optional.of("+919876543209"));

        AshaWorkerController ctrl = new AshaWorkerController(workerService, choService, currentUser);
        ResponseStatusException ex = assertThrows(ResponseStatusException.class, () -> ctrl.getFamilyDetail(42));
        assertEquals(HttpStatus.FORBIDDEN, ex.getStatusCode());
        verify(workerService, never()).getFamilyDetail(42);
    }

    @Test
    void ownAshaFamilyAccessIsAllowed() {
        AshaWorkerService workerService = mock(AshaWorkerService.class);
        ChoReferralService choService = mock(ChoReferralService.class);
        CurrentUser currentUser = mock(CurrentUser.class);

        when(currentUser.get()).thenReturn(new JwtService.DecodedToken("+919876543210", "ASHA", null));
        when(currentUser.requireAshaPhone()).thenReturn("+919876543210");
        when(workerService.getFamilyOwnerPhone(7)).thenReturn(Optional.of("9876543210"));
        FamilyDetailDto dto = new FamilyDetailDto();
        dto.setId(7);
        when(workerService.getFamilyDetail(7)).thenReturn(dto);

        AshaWorkerController ctrl = new AshaWorkerController(workerService, choService, currentUser);
        assertEquals(7, ctrl.getFamilyDetail(7).getBody().getId());
    }

    @Test
    void crossAshaFollowUpCompletionIsRejectedWith403() {
        FollowUpService followUpService = mock(FollowUpService.class);
        ChoReferralService choService = mock(ChoReferralService.class);
        CurrentUser currentUser = mock(CurrentUser.class);

        when(currentUser.get()).thenReturn(new JwtService.DecodedToken("+919876543210", "ASHA", null));
        when(currentUser.requireAshaPhone()).thenReturn("+919876543210");
        when(followUpService.getTaskOwnerPhone(99)).thenReturn(Optional.of("9876543208"));

        FollowUpController ctrl = new FollowUpController(followUpService, choService, currentUser);
        ResponseStatusException ex = assertThrows(ResponseStatusException.class,
                () -> ctrl.completeFollowUp(99, Map.of("notes", "done")));
        assertEquals(HttpStatus.FORBIDDEN, ex.getStatusCode());
        verify(followUpService, never()).completeFollowUp(anyInt(), any());
    }

    @Test
    void crossAshaSurveyReadIsRejectedWith403() {
        SurveyService surveyService = mock(SurveyService.class);
        AshaWorkerService workerService = mock(AshaWorkerService.class);
        ChoReferralService choService = mock(ChoReferralService.class);
        CurrentUser currentUser = mock(CurrentUser.class);

        SurveyResponseDto dto = new SurveyResponseDto();
        dto.setId(15);
        dto.setAshaWorkerPhone("9876543209");
        when(surveyService.getResponse(15)).thenReturn(dto);
        when(currentUser.get()).thenReturn(new JwtService.DecodedToken("+919876543210", "ASHA", null));
        when(currentUser.requireAshaPhone()).thenReturn("+919876543210");

        SurveyController ctrl = new SurveyController(surveyService, workerService, choService, currentUser);
        ResponseStatusException ex = assertThrows(ResponseStatusException.class, () -> ctrl.getResponse(15));
        assertEquals(HttpStatus.FORBIDDEN, ex.getStatusCode());
    }

    @Test
    void anmMeRequiresAuthenticatedPhoneWithoutDefaultFallback() {
        AnmService anmService = mock(AnmService.class);
        CurrentUser currentUser = mock(CurrentUser.class);
        ChoReferralService choService = mock(ChoReferralService.class);

        when(currentUser.getAshaPhone()).thenReturn(null);
        AnmController ctrl = new AnmController(anmService, currentUser, choService);
        ResponseStatusException ex = assertThrows(ResponseStatusException.class, ctrl::getMe);
        assertEquals(HttpStatus.UNAUTHORIZED, ex.getStatusCode());
    }
}
