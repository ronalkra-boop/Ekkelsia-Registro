import React, { Suspense, lazy, useState } from 'react';
import { Clock, ShieldAlert, X } from 'lucide-react';
import { ChurchStoreProvider, useChurchStore } from './context/ChurchStoreContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { OverviewView } from './components/OverviewView';
import { MobileBottomNav } from './components/MobileBottomNav';
import { OfflineIndicator } from './components/OfflineIndicator';
import { getTodayLocalIso } from './utils/dateUtils';
import type { AppSection, CustomSheet } from './types/church';

const MembersView = lazy(() =>
  import('./components/MembersView').then((m) => ({ default: m.MembersView }))
);
const FamiliesView = lazy(() =>
  import('./components/FamiliesView').then((m) => ({ default: m.FamiliesView }))
);
const MinistriesView = lazy(() =>
  import('./components/MinistriesView').then((m) => ({ default: m.MinistriesView }))
);
const EventsView = lazy(() =>
  import('./components/EventsView').then((m) => ({ default: m.EventsView }))
);
const AttendanceView = lazy(() =>
  import('./components/AttendanceView').then((m) => ({ default: m.AttendanceView }))
);
const ExcelImportView = lazy(() =>
  import('./components/ExcelImportView').then((m) => ({ default: m.ExcelImportView }))
);
const SchemaExplorerView = lazy(() =>
  import('./components/SchemaExplorerView').then((m) => ({ default: m.SchemaExplorerView }))
);
const TeamAccessView = lazy(() =>
  import('./components/TeamAccessView').then((m) => ({ default: m.TeamAccessView }))
);

function SectionLoadingFallback() {
  return (
    <div className="bg-white border border-slate-200 rounded-lg p-10 text-center">
      <div className="w-6 h-6 border-2 border-slate-200 border-t-blue-900 rounded-full animate-spin mx-auto" />
      <p className="mt-3 text-xs text-slate-500">Cargando sección...</p>
    </div>
  );
}

function AccessGateScreen({
  mode,
  email,
  onSignOut,
}: {
  mode: 'checking' | 'pending' | 'suspended';
  email: string;
  onSignOut: () => void;
}) {
  if (mode === 'checking') {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="bg-white border border-slate-200 rounded-xl p-8 max-w-md w-full text-center space-y-3">
          <div className="w-8 h-8 border-2 border-slate-200 border-t-blue-900 rounded-full animate-spin mx-auto" />
          <h1 className="text-base font-semibold text-slate-900">Verificando acceso</h1>
          <p className="text-sm text-slate-600">
            Estamos comprobando los permisos de tu cuenta en IBM Casa de Dios.
          </p>
        </div>
      </div>
    );
  }

  const isSuspended = mode === 'suspended';
  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
      <div
        className="bg-white border border-slate-200 rounded-xl p-8 max-w-lg w-full text-center space-y-4"
        data-testid="access-gate-screen"
      >
        <div
          className={`w-12 h-12 rounded-full flex items-center justify-center mx-auto ${
            isSuspended ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-700'
          }`}
        >
          {isSuspended ? <ShieldAlert className="w-6 h-6" /> : <Clock className="w-6 h-6" />}
        </div>
        <div className="space-y-1.5">
          <h1 className="text-lg font-semibold text-slate-900">
            {isSuspended ? 'Acceso suspendido' : 'Acceso pendiente de autorización'}
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            {isSuspended
              ? `La cuenta ${email} fue suspendida por la administración de la iglesia. Comunícate con el pastor o la secretaría si consideras que es un error.`
              : `Tu cuenta ${email} aún no tiene una invitación activa en IBM Casa de Dios. Pide al pastor o administrador que te invite desde «Personal y Roles» usando este mismo correo.`}
          </p>
        </div>
        <div className="pt-2">
          <button
            type="button"
            onClick={onSignOut}
            className="px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-md"
          >
            Cerrar sesión
          </button>
        </div>
      </div>
    </div>
  );
}

function ChurchAppShell() {
  const [activeSection, setActiveSection] = useState<AppSection>('resumen');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [openNewMemberTrigger, setOpenNewMemberTrigger] = useState(0);
  const [attendanceEventId, setAttendanceEventId] = useState<string | undefined>(undefined);

  const {
    user,
    accessStatus,
    capabilities,
    signOutUser,
    members,
    families,
    ministries,
    events,
    attendances,
    customSheets,
    loadCustomSheetRows,
    feedbackBanner,
    clearFeedback,
  } = useChurchStore();

  if (accessStatus === 'checking' || accessStatus === 'pending' || accessStatus === 'suspended') {
    return (
      <AccessGateScreen
        mode={accessStatus}
        email={user?.email ?? ''}
        onSignOut={() => void signOutUser()}
      />
    );
  }

  const handleExportAllExcel = async () => {
    const sheetsWithRows: CustomSheet[] = await Promise.all(
      customSheets.map(async (sheet) => {
        if (sheet.rows.length >= sheet.totalFilas && sheet.totalFilas > 0) {
          return sheet;
        }
        if (sheet.totalFilas === 0) return sheet;
        const rows = await loadCustomSheetRows(sheet.id);
        return { ...sheet, rows };
      })
    );
    const { downloadExcelBuffer, exportDatabaseToExcelBuffer } = await import('./utils/excelAnalyzer');
    const buf = await exportDatabaseToExcelBuffer({
      members,
      families,
      ministries,
      events,
      attendances,
      customSheets: sheetsWithRows,
    });
    downloadExcelBuffer(buf, `ekklesia_registro_${getTodayLocalIso()}.xlsx`);
  };

  const handleOpenNewMemberFromAnywhere = () => {
    setActiveSection('miembros');
    if (capabilities.canEditMembers) {
      setOpenNewMemberTrigger((n) => n + 1);
    }
  };

  const handleOpenAttendanceForEvent = (eventId: string) => {
    setAttendanceEventId(eventId);
    setActiveSection('asistencia');
  };

  const handleSelectSection = (section: AppSection) => {
    clearFeedback();
    if (section === 'asistencia') {
      setAttendanceEventId(undefined);
    }
    setActiveSection(section);
  };

  const canQuickCreate = activeSection === 'resumen' && capabilities.canEditMembers;

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      <Sidebar
        activeSection={activeSection}
        onSelect={handleSelectSection}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <TopBar
          activeSection={activeSection}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onNavigate={handleSelectSection}
          onExportAllExcel={() => void handleExportAllExcel()}
          onQuickCreate={canQuickCreate ? handleOpenNewMemberFromAnywhere : undefined}
          quickCreateLabel={canQuickCreate ? 'Nuevo Miembro' : undefined}
        />

        {feedbackBanner && (
          <div
            role="status"
            className={`px-4 sm:px-6 lg:px-8 py-2.5 text-xs border-b flex items-center justify-between gap-4 ${
              feedbackBanner.type === 'error'
                ? 'bg-rose-50 border-rose-200 text-rose-900'
                : 'bg-emerald-50 border-emerald-200 text-emerald-900'
            }`}
          >
            <span>{feedbackBanner.message}</span>
            <button
              type="button"
              onClick={clearFeedback}
              aria-label="Descartar notificación"
              className="p-1 hover:opacity-75"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-5 sm:py-6 pb-24 lg:pb-8 max-w-[1440px] w-full mx-auto">
          {activeSection === 'resumen' && (
            <OverviewView
              onNavigate={handleSelectSection}
              onOpenNewMember={handleOpenNewMemberFromAnywhere}
              onOpenAttendanceForEvent={handleOpenAttendanceForEvent}
            />
          )}
          <Suspense fallback={<SectionLoadingFallback />}>
            {activeSection === 'miembros' && (
              <MembersView externalOpenNewTrigger={openNewMemberTrigger} />
            )}
            {activeSection === 'familias' && <FamiliesView />}
            {activeSection === 'ministerios' && <MinistriesView />}
            {activeSection === 'eventos' && (
              <EventsView onOpenAttendanceForEvent={handleOpenAttendanceForEvent} />
            )}
            {activeSection === 'asistencia' && (
              <AttendanceView initialEventId={attendanceEventId} />
            )}
            {activeSection === 'excel' && <ExcelImportView />}
            {activeSection === 'modelo' && <SchemaExplorerView />}
            {activeSection === 'equipo' && <TeamAccessView />}
          </Suspense>
        </main>
      </div>

      <MobileBottomNav
        activeSection={activeSection}
        onSelect={handleSelectSection}
        onOpenMenu={() => setMobileMenuOpen(true)}
      />
      <OfflineIndicator />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ChurchStoreProvider>
        <ChurchAppShell />
      </ChurchStoreProvider>
    </ErrorBoundary>
  );
}
