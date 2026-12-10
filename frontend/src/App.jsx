import React from 'react';
import { BrowserRouter, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import { RoleShell, HealthRecordsLayout } from './components/Layout';
import { ErrorBoundary } from './components/ErrorBoundary';

import Landing from './pages/Landing';
import Login from './pages/Login';
import Book from './pages/Book';
import SelectPatient from './pages/SelectPatient';
import FindHospital from './pages/FindHospital';
import BloodConnect from './pages/BloodConnect';
import Track from './pages/Track';
import TokenDetail from './pages/TokenDetail';

import AshaAdminDashboard from './pages/admin/AshaAdminDashboard';
import AdminQueue from './pages/admin/AdminQueue';
import AdminCounters from './pages/admin/AdminCounters';
import AdminMissed from './pages/admin/AdminMissed';
import AdminHistory from './pages/admin/AdminHistory';
import AdminHospitals from './pages/admin/AdminHospitals';

import PatientQueue from './pages/patient/PatientQueue';
import PatientFamily from './pages/patient/PatientFamily';
import PatientRecordsHub from './pages/patient/PatientRecordsHub';
import PatientAccess from './pages/patient/PatientAccess';
import HealthRecordsScreen from './pages/patient/HealthRecordsScreen';

import DoctorProfile from './pages/doctor/DoctorProfile';
import DoctorConsultation from './pages/doctor/DoctorConsultation';
import DoctorServeEncounter from './pages/doctor/DoctorServeEncounter';
import DoctorCourses from './pages/doctor/DoctorCourses';
import DoctorReferrals from './pages/doctor/DoctorReferrals';
import DoctorAccess from './pages/doctor/DoctorAccess';
import DoctorPatients from './pages/doctor/DoctorPatients';

import AshaApp from './pages/asha/AshaApp';

import MbmcLogin from './pages/mbmc/MbmcLogin';
import MbmcShell from './pages/mbmc/MbmcShell';
import MbmcOverviewPage from './pages/mbmc/MbmcOverviewPage';
import MbmcDocumentsPage from './pages/mbmc/MbmcDocumentsPage';
import { MbmcRequirePerm } from './pages/mbmc/mbmcUi';
import { MbmcOrganisationPage, MbmcUsersPage } from './pages/mbmc/MbmcOrgAndUsersPages';
import {
  MbmcAshaManagementPage,
  MbmcHouseholdManagementPage,
  MbmcBeneficiaryManagementPage,
} from './pages/mbmc/MbmcAshaAndRegistryPages';
import { MbmcAssignmentsPage, MbmcVisitsPage } from './pages/mbmc/MbmcOperationsPages';
import {
  MbmcMchPage,
  MbmcImmunisationPage,
  MbmcNcdPage,
  MbmcTbPage,
  MbmcVectorPage,
  MbmcOutreachPage,
} from './pages/mbmc/MbmcProgrammesPages';
import {
  MbmcIncentivesPage,
  MbmcInventoryPage,
  MbmcReportsPage,
} from './pages/mbmc/MbmcFinanceGovernancePages';

function MbmcPermRoute({ perm, children }) {
  const navigate = useNavigate();
  return (
    <MbmcRequirePerm perm={perm} onBack={() => navigate('/mbmc')}>
      {children}
    </MbmcRequirePerm>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <ErrorBoundary>
            <Routes>
              <Route path="/" element={<Landing />} />
              <Route path="/book" element={<Book />} />
              <Route path="/select-patient" element={<SelectPatient />} />
              <Route path="/find-hospital" element={<FindHospital />} />
              <Route path="/blood-connect" element={<BloodConnect />} />
              <Route path="/hospitals" element={<FindHospital />} />
              <Route path="/hospital" element={<FindHospital />} />
              <Route path="/hospital-view" element={<FindHospital />} />
              <Route path="/hospital/view" element={<FindHospital />} />
              <Route path="/track" element={<Track />} />
              <Route path="/track/:phone" element={<Track />} />
              <Route path="/token/:id" element={<TokenDetail />} />
              <Route path="/login/:role" element={<Login />} />
              <Route path="/records-select" element={<HealthRecordsScreen />} />
              <Route path="/demo/health-records" element={<HealthRecordsScreen />} />

              {/* Dedicated ASHA Mobile Module App as a Separate Component */}
              <Route path="/asha" element={<AshaApp />} />
              <Route path="/asha-app" element={<AshaApp />} />
              <Route path="/asha-worker" element={<AshaApp />} />
              <Route path="/asha/mobile" element={<AshaApp />} />
              <Route path="/asha-dashboard" element={<AshaAdminDashboard />} />

              {/* MBMC Public Health ASHA Programme Administration Panel */}
              <Route path="/mbmc/login" element={<MbmcLogin />} />
              <Route path="/mbmc" element={<MbmcShell />}>
                <Route index element={<MbmcPermRoute perm="OVERVIEW_VIEW"><MbmcOverviewPage /></MbmcPermRoute>} />
                <Route path="organisation" element={<MbmcPermRoute perm="ORG_VIEW"><MbmcOrganisationPage /></MbmcPermRoute>} />
                <Route path="users" element={<MbmcPermRoute perm="USER_VIEW"><MbmcUsersPage /></MbmcPermRoute>} />
                <Route path="ashas" element={<MbmcPermRoute perm="ASHA_VIEW"><MbmcAshaManagementPage /></MbmcPermRoute>} />
                <Route path="households" element={<MbmcPermRoute perm="HOUSEHOLD_VIEW"><MbmcHouseholdManagementPage /></MbmcPermRoute>} />
                <Route path="beneficiaries" element={<MbmcPermRoute perm="BENEFICIARY_VIEW"><MbmcBeneficiaryManagementPage /></MbmcPermRoute>} />
                <Route path="assignments" element={<MbmcPermRoute perm="ASSIGNMENT_VIEW"><MbmcAssignmentsPage /></MbmcPermRoute>} />
                <Route path="visits" element={<MbmcPermRoute perm="VISIT_MONITOR_VIEW"><MbmcVisitsPage /></MbmcPermRoute>} />
                <Route path="programmes/mch" element={<MbmcPermRoute perm="PROGRAMME_MCH_VIEW"><MbmcMchPage /></MbmcPermRoute>} />
                <Route path="programmes/immunisation" element={<MbmcPermRoute perm="PROGRAMME_IMMUNIZATION_VIEW"><MbmcImmunisationPage /></MbmcPermRoute>} />
                <Route path="programmes/ncd" element={<MbmcPermRoute perm="PROGRAMME_NCD_VIEW"><MbmcNcdPage /></MbmcPermRoute>} />
                <Route path="programmes/tb" element={<MbmcPermRoute perm="PROGRAMME_TB_VIEW"><MbmcTbPage /></MbmcPermRoute>} />
                <Route path="programmes/vector" element={<MbmcPermRoute perm="PROGRAMME_VECTOR_VIEW"><MbmcVectorPage /></MbmcPermRoute>} />
                <Route path="programmes/outreach" element={<MbmcPermRoute perm="OVERVIEW_VIEW"><MbmcOutreachPage /></MbmcPermRoute>} />
                <Route path="incentives" element={<MbmcPermRoute perm="INCENTIVE_VIEW"><MbmcIncentivesPage /></MbmcPermRoute>} />
                <Route path="inventory" element={<MbmcPermRoute perm="INVENTORY_VIEW"><MbmcInventoryPage /></MbmcPermRoute>} />
                <Route path="reports" element={<MbmcPermRoute perm="REPORT_VIEW"><MbmcReportsPage /></MbmcPermRoute>} />
                <Route path="documents" element={<MbmcPermRoute perm="DOCUMENT_VIEW"><MbmcDocumentsPage /></MbmcPermRoute>} />
                <Route path="audit" element={<Navigate to="/mbmc" replace />} />
                <Route path="settings" element={<Navigate to="/mbmc" replace />} />
                <Route path="*" element={<Navigate to="/mbmc" replace />} />
              </Route>

              {/* Hospital Admin & Counter Staff Console */}
              <Route path="/admin" element={<RoleShell role="admin" />}>
                <Route index element={<AdminQueue />} />
                <Route path="counters" element={<AdminCounters />} />
                <Route path="missed" element={<AdminMissed />} />
                <Route path="history" element={<AdminHistory />} />
                <Route path="hospitals" element={<AdminHospitals />} />
                <Route path="asha" element={<AshaAdminDashboard />} />
              </Route>

              {/* Ayushman Patient Portal Console (the old layout, kept as it is) */}
              <Route path="/patient" element={<RoleShell role="patient" />}>
                <Route index element={<PatientQueue />} />
                <Route path="family" element={<PatientFamily />} />
                <Route path="access" element={<PatientAccess />} />
              </Route>

              {/* Dedicated Layout for Health and Records (prevents page inside page) */}
              <Route element={<HealthRecordsLayout />}>
                <Route path="/patient/records" element={<PatientRecordsHub />} />
                <Route path="/patient/courses" element={<Navigate to="/patient/records?tab=courses" replace />} />
                <Route path="/patient/referrals" element={<Navigate to="/patient/records?tab=referrals" replace />} />
                <Route path="/patient/history" element={<Navigate to="/patient/records?tab=history" replace />} />
                <Route path="/patient/documents" element={<Navigate to="/patient/records?tab=documents" replace />} />
              </Route>

              <Route path="/doctor" element={<RoleShell role="doctor" />}>
                <Route index element={<DoctorProfile />} />
                <Route path="consultation" element={<DoctorConsultation />} />
                <Route path="serve" element={<DoctorServeEncounter />} />
                <Route path="serve/:tokenId" element={<DoctorServeEncounter />} />
                <Route path="courses" element={<DoctorCourses />} />
                <Route path="referrals" element={<DoctorReferrals />} />
                <Route path="access" element={<DoctorAccess />} />
                <Route path="patients" element={<DoctorPatients />} />
              </Route>

              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </ErrorBoundary>
        </BrowserRouter>
      </ToastProvider>
    </AuthProvider>
  );
}
