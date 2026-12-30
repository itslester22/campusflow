import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider } from './providers/AuthProvider'
import { ThemeProvider } from './providers/ThemeProvider'
import { ToastProvider } from './providers/ToastProvider'
import { ConfirmProvider } from './providers/ConfirmProvider'
import { ProtectedRoute } from './components/layout/ProtectedRoute'
import { AppLayout } from './components/layout/AppLayout'
import { LoginPage } from './features/auth/LoginPage'
import { FeedPage } from './features/feed/FeedPage'
import { PostApprovalsPage } from './features/feed/PostApprovalsPage'
import { AnnouncementsPage } from './features/announcements/AnnouncementsPage'
import { EventsPage, EventDetailPage } from './features/events/EventsPage'
import { AttendancePage } from './features/attendance/AttendancePage'
import { EventAttendanceDashboardPage } from './features/attendance/EventAttendanceDashboardPage'
import { FinesDashboardPage } from './features/attendance/FinesDashboardPage'
import { QrPassPage } from './features/qr-pass/QrPassPage'
import { CalendarPage } from './features/calendar/CalendarPage'
import { NotificationsPage } from './features/notifications/NotificationsPage'
import { ProfilePage } from './features/profile/ProfilePage'
import { OrganizationPage, OrgSettingsPage } from './features/organization/OrganizationPage'
import { OrgMembersPage } from './features/organization/OrgMembersPage'
import { OrgRolesPage } from './features/organization/OrgRolesPage'
import { SuperAdminDashboardPage } from './features/super-admin/SuperAdminDashboardPage'
import { SuperAdminUsersPage } from './features/super-admin/SuperAdminUsersPage'
import { SuperAdminOrganizationsPage } from './features/super-admin/SuperAdminOrganizationsPage'
import { SuperAdminCollegesPage } from './features/super-admin/SuperAdminCollegesPage'
import { SuperAdminRolesPage } from './features/super-admin/SuperAdminRolesPage'
import { SuperAdminAuditPage } from './features/super-admin/SuperAdminAuditPage'
import { SuperAdminBugReportsPage } from './features/super-admin/SuperAdminBugReportsPage'
import { SuperAdminAntiCheatPage } from './features/super-admin/SuperAdminAntiCheatPage'
import { SuperAdminIntegritySettingsPage } from './features/super-admin/SuperAdminIntegritySettingsPage'
import { BugReportPage } from './features/support/BugReportPage'
import { AboutPage } from './features/about/AboutPage'
import { SchedulingPage } from './features/scheduling/SchedulingPage'

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <ToastProvider>
          <ConfirmProvider>
            <BrowserRouter>
              <Routes>
                <Route path="/login" element={<LoginPage />} />

                {/* Community experience */}
                <Route
                  element={
                    <ProtectedRoute>
                      <AppLayout />
                    </ProtectedRoute>
                  }
                >
                  <Route
                    path="/overview"
                    element={
                      <ProtectedRoute requireMembership>
                        <OrganizationPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route path="/feed" element={<FeedPage />} />
                  <Route path="/manage/scheduling" element={<ProtectedRoute requireOrgManagement><SchedulingPage /></ProtectedRoute>} />
                  <Route path="/system/scheduling" element={<ProtectedRoute requireSuperAdmin><SchedulingPage /></ProtectedRoute>} />
                  <Route path="/dashboard" element={<Navigate to="/feed" replace />} />
                  <Route path="/" element={<Navigate to="/feed" replace />} />
                  <Route path="/announcements" element={<AnnouncementsPage />} />
                  <Route path="/events" element={<EventsPage />} />
                  <Route path="/events/:eventId" element={<EventDetailPage />} />
                  <Route path="/attendance" element={<AttendancePage />} />
                  <Route path="/qr-pass" element={<QrPassPage />} />
                  <Route path="/meetings" element={<Navigate to="/events?category=Meeting" replace />} />
                  <Route path="/calendar" element={<CalendarPage />} />
                  <Route path="/notifications" element={<NotificationsPage />} />
                  <Route path="/profile" element={<ProfilePage />} />
                  <Route path="/report-bug" element={<BugReportPage />} />
                  <Route path="/about" element={<AboutPage />} />

                  {/* Legacy organization links → management area / overview */}
                  <Route path="/organization" element={<Navigate to="/overview" replace />} />
                  <Route path="/organization/members" element={<Navigate to="/manage/members" replace />} />
                  <Route path="/organization/roles" element={<Navigate to="/manage/roles" replace />} />
                  <Route path="/organization/settings" element={<Navigate to="/manage/settings" replace />} />

                  {/* Legacy super-admin links → system area */}
                  <Route path="/super-admin" element={<Navigate to="/system" replace />} />
                  <Route path="/super-admin/users" element={<Navigate to="/system/people" replace />} />
                  <Route
                    path="/super-admin/organizations"
                    element={<Navigate to="/system/organizations" replace />}
                  />
                  <Route path="/super-admin/colleges" element={<Navigate to="/system/colleges" replace />} />
                  <Route path="/super-admin/roles" element={<Navigate to="/system/roles" replace />} />
                  <Route path="/super-admin/audit" element={<Navigate to="/system/activity" replace />} />
                  <Route path="/super-admin/anti-cheat" element={<Navigate to="/system/integrity" replace />} />

                  {/* Organization management (admins/moderators with permissions; rules enforce) */}
                  <Route
                    path="/manage"
                    element={
                      <ProtectedRoute requireOrgManagement>
                        <FeedPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/manage/overview"
                    element={
                      <ProtectedRoute requireOrgManagement>
                        <OrganizationPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/manage/members"
                    element={
                      <ProtectedRoute requireOrgManagement>
                        <OrgMembersPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/manage/roles"
                    element={
                      <ProtectedRoute requireOrgManagement>
                        <OrgRolesPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/manage/settings"
                    element={
                      <ProtectedRoute requireOrgManagement>
                        <OrgSettingsPage />
                      </ProtectedRoute>
                    }
                  />
                  {/* Management content areas reuse the community pages, scoped to the org */}
                  <Route path="/manage/posts" element={<Navigate to="/manage" replace />} />
                  <Route
                    path="/manage/post-approvals"
                    element={
                      <ProtectedRoute requireOrgManagement>
                        <PostApprovalsPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/manage/announcements"
                    element={
                      <ProtectedRoute requireOrgManagement>
                        <AnnouncementsPage management />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/manage/events"
                    element={
                      <ProtectedRoute requireOrgManagement>
                        <EventsPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/manage/events/:eventId"
                    element={
                      <ProtectedRoute requireOrgManagement>
                        <EventDetailPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/manage/calendar"
                    element={
                      <ProtectedRoute requireOrgManagement>
                        <CalendarPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route path="/manage/meetings" element={<Navigate to="/manage/events?category=Meeting" replace />} />
                  <Route
                    path="/manage/attendance"
                    element={
                      <ProtectedRoute requireOrgManagement>
                        <EventAttendanceDashboardPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/manage/attendance/event/:eventId"
                    element={
                      <ProtectedRoute requireOrgManagement>
                        <EventAttendanceDashboardPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/manage/fines"
                    element={
                      <ProtectedRoute requireOrgManagement>
                        <FinesDashboardPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/manage/about"
                    element={
                      <ProtectedRoute requireOrgManagement>
                        <AboutPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/manage/report-bug"
                    element={
                      <ProtectedRoute requireOrgManagement>
                        <BugReportPage />
                      </ProtectedRoute>
                    }
                  />

                  {/* System administration (rules double-enforce) */}
                  <Route
                    path="/system"
                    element={
                      <ProtectedRoute requireSuperAdmin>
                        <SuperAdminDashboardPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/system/people"
                    element={
                      <ProtectedRoute requireSuperAdmin>
                        <SuperAdminUsersPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/system/organizations"
                    element={
                      <ProtectedRoute requireSuperAdmin>
                        <SuperAdminOrganizationsPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/system/colleges"
                    element={
                      <ProtectedRoute requireSuperAdmin>
                        <SuperAdminCollegesPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/system/roles"
                    element={
                      <ProtectedRoute requireSuperAdmin>
                        <SuperAdminRolesPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/system/announcements"
                    element={
                      <ProtectedRoute requireSuperAdmin>
                        <SuperAdminAuditPage initialTab="announcements" />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/system/anti-cheat"
                    element={<Navigate to="/system/integrity" replace />}
                  />
                  <Route
                    path="/system/integrity"
                    element={
                      <ProtectedRoute requireSuperAdmin>
                        <SuperAdminAntiCheatPage area="overview" />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/system/integrity/signals"
                    element={
                      <ProtectedRoute requireSuperAdmin>
                        <SuperAdminAntiCheatPage area="signals" />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/system/integrity/presence"
                    element={
                      <ProtectedRoute requireSuperAdmin>
                        <SuperAdminAntiCheatPage area="presence" />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/system/integrity/reviews"
                    element={
                      <ProtectedRoute requireSuperAdmin>
                        <SuperAdminAntiCheatPage area="reviews" />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/system/integrity/audit"
                    element={
                      <ProtectedRoute requireSuperAdmin>
                        <SuperAdminAntiCheatPage area="audit" />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/system/integrity/settings"
                    element={
                      <ProtectedRoute requireSuperAdmin>
                        <SuperAdminIntegritySettingsPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/system/bug-reports"
                    element={
                      <ProtectedRoute requireSuperAdmin>
                        <SuperAdminBugReportsPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/system/activity"
                    element={
                      <ProtectedRoute requireSuperAdmin>
                        <SuperAdminAuditPage initialTab="audit" />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/system/settings"
                    element={
                      <ProtectedRoute requireSuperAdmin>
                        <SuperAdminAuditPage initialTab="settings" />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/system/about"
                    element={
                      <ProtectedRoute requireSuperAdmin>
                        <AboutPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/system/report-bug"
                    element={
                      <ProtectedRoute requireSuperAdmin>
                        <BugReportPage />
                      </ProtectedRoute>
                    }
                  />
                </Route>

                <Route path="*" element={<Navigate to="/feed" replace />} />
              </Routes>
            </BrowserRouter>
          </ConfirmProvider>
        </ToastProvider>
      </AuthProvider>
    </ThemeProvider>
  )
}
