import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Code2,
  Compass,
  Cpu,
  FolderGit2,
  FolderKanban,
  Languages,
  LayoutDashboard,
  Menu,
  MessageSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  Stethoscope,
  Sun,
  UserCheck,
  X,
} from 'lucide-react';
import { AccountModal } from '../components/AccountModal.tsx';
import { CommandPalette } from '../components/CommandPalette.tsx';
import { OnboardingWizard } from '../components/OnboardingWizard.tsx';
import { useApp } from '../contexts/AppContext.tsx';
import type { NavRoute } from '../types/index.ts';

interface AppShellProps {
  children: React.ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const {
    route,
    setRoute,
    t,
    createNewConversation,
    setActiveConversationId,
    models,
    githubStatus,
    authUser,
    settings,
    updateSettings,
  } = useApp();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);

  // Global Ctrl+K / Cmd+K shortcut for Command Palette + custom modal events
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen((prev) => !prev);
      }
    };
    const onOpenOnboarding = () => setOnboardingOpen(true);
    const onOpenAccount = () => setAccountOpen(true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('omniai:open-onboarding', onOpenOnboarding);
    window.addEventListener('omniai:open-account', onOpenAccount);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('omniai:open-onboarding', onOpenOnboarding);
      window.removeEventListener('omniai:open-account', onOpenAccount);
    };
  }, []);

  const navItems: Array<{ id: NavRoute; label: string; icon: React.ReactNode }> = [
    { id: 'dashboard', label: t('navDashboard'), icon: <LayoutDashboard className="h-4 w-4" /> },
    { id: 'chat', label: t('navChat'), icon: <MessageSquare className="h-4 w-4" /> },
    { id: 'studio', label: t('navStudio'), icon: <Code2 className="h-4 w-4" /> },
    { id: 'projects', label: t('navProjects'), icon: <FolderKanban className="h-4 w-4" /> },
    { id: 'models', label: t('navModels'), icon: <Cpu className="h-4 w-4" /> },
    { id: 'diagnostics', label: t('navDiagnostics'), icon: <Stethoscope className="h-4 w-4" /> },
    { id: 'analytics', label: t('navAnalytics'), icon: <BarChart3 className="h-4 w-4" /> },
    { id: 'github', label: t('navGitHub'), icon: <FolderGit2 className="h-4 w-4" /> },
    { id: 'settings', label: t('navSettings'), icon: <Settings className="h-4 w-4" /> },
  ];

  const activeNavLabel = navItems.find((item) => item.id === route)?.label || t('appName');
  const primaryModel = [...models]
    .filter((m) => m.enabled)
    .sort((a, b) => a.priority - b.priority)[0];

  const handlePrimaryTopAction = async () => {
    if (route === 'models') {
      setRoute('models');
      window.dispatchEvent(new CustomEvent('omniai:open-add-model'));
      return;
    }
    if (route === 'projects') {
      window.dispatchEvent(new CustomEvent('omniai:open-new-project'));
      return;
    }
    const conv = await createNewConversation();
    setActiveConversationId(conv.id);
    setRoute('chat');
  };

  const primaryActionLabel =
    route === 'models'
      ? t('addNewModel')
      : route === 'projects'
        ? t('newProject')
        : t('newChat');

  const navigate = (target: NavRoute) => {
    setRoute(target);
    setMobileMenuOpen(false);
  };

  const isDarkActive =
    settings.theme === 'dark' ||
    (settings.theme === 'system' &&
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);

  const toggleLanguage = () => {
    updateSettings({ language: settings.language === 'ar' ? 'en' : 'ar' });
  };

  const toggleTheme = () => {
    updateSettings({ theme: isDarkActive ? 'light' : 'dark' });
  };

  return (
    <div className="min-h-screen flex bg-white dark:bg-[#212121] text-neutral-900 dark:text-neutral-100">
      {/* Desktop ChatGPT-style Sidebar */}
      {!sidebarCollapsed && (
        <aside className="hidden lg:flex lg:w-60 lg:flex-col lg:shrink-0 border-e border-neutral-200 dark:border-neutral-800 bg-[#F9F9F9] dark:bg-[#171717]">
          <div className="h-14 flex items-center justify-between px-4 border-b border-neutral-200/80 dark:border-neutral-800">
            <button
              type="button"
              onClick={() => navigate('dashboard')}
              className="text-base font-bold tracking-tight text-neutral-900 dark:text-neutral-100 whitespace-nowrap shrink-0 font-display"
            >
              {t('appName')}
            </button>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setOnboardingOpen(true)}
                title={t('guidedTour')}
                aria-label={t('guidedTour')}
                className="p-1.5 rounded-lg text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100 hover:bg-neutral-200/60 dark:hover:bg-neutral-800"
              >
                <Compass className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setSidebarCollapsed(true)}
                title="Collapse sidebar"
                aria-label="Collapse sidebar"
                className="p-1.5 rounded-lg text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100 hover:bg-neutral-200/60 dark:hover:bg-neutral-800"
              >
                <PanelLeftClose className="h-4 w-4" />
              </button>
            </div>
          </div>

          <nav className="flex-1 px-2.5 py-3 space-y-0.5 overflow-y-auto" aria-label="Primary Navigation">
            {navItems.map((item) => {
              const active = route === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(item.id)}
                  className={`w-full flex items-center gap-3 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-neutral-200/80 dark:bg-neutral-800 text-neutral-900 dark:text-white'
                      : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-200/50 dark:hover:bg-neutral-800/60 hover:text-neutral-900 dark:hover:text-neutral-100'
                  }`}
                >
                  <span className="shrink-0">{item.icon}</span>
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="p-3.5 border-t border-neutral-200/80 dark:border-neutral-800 space-y-2 text-xs text-neutral-500 dark:text-neutral-400">
            <div className="flex items-center justify-between gap-2">
              <span>{t('activeModel')}</span>
              <span className="font-mono tabular-nums text-neutral-800 dark:text-neutral-200 truncate max-w-[110px]">
                {primaryModel ? primaryModel.displayName : 'None'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>GitHub</span>
              <span className="text-neutral-700 dark:text-neutral-300 truncate">
                {githubStatus.connected && githubStatus.user
                  ? `@${githubStatus.user.login}`
                  : 'Not connected'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setAccountOpen(true)}
              className="w-full pt-2 border-t border-neutral-200/70 dark:border-neutral-800 flex items-center justify-between gap-2 text-start hover:text-neutral-900 dark:hover:text-neutral-100"
            >
              <span className="inline-flex items-center gap-1.5">
                <UserCheck className="h-3.5 w-3.5" />
                <span>{authUser ? authUser.displayName : 'Local Personal'}</span>
              </span>
              <span className="font-mono text-[10px] text-emerald-700 dark:text-emerald-400">
                {settings.runtimeMode === 'hosted' ? 'hosted' : 'local'}
              </span>
            </button>
          </div>
        </aside>
      )}

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-neutral-950/40"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-50 w-64 max-w-[80vw] flex flex-col bg-[#F9F9F9] dark:bg-[#171717] border-e border-neutral-200 dark:border-neutral-800">
            <div className="h-14 flex items-center justify-between px-4 border-b border-neutral-200 dark:border-neutral-800">
              <span className="text-base font-bold font-display">{t('appName')}</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100"
                aria-label="Close navigation"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
              {navItems.map((item) => {
                const active = route === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigate(item.id)}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-neutral-200/80 dark:bg-neutral-800 text-neutral-900 dark:text-white'
                        : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-200/50 dark:hover:bg-neutral-800'
                    }`}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Clean ChatGPT-style Top Bar */}
        <header className="h-14 shrink-0 flex items-center justify-between gap-4 px-4 sm:px-6 border-b border-neutral-200/90 dark:border-neutral-800 bg-white dark:bg-[#212121]">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ms-2 rounded-lg text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            {sidebarCollapsed && (
              <button
                type="button"
                onClick={() => setSidebarCollapsed(false)}
                title="Expand sidebar"
                aria-label="Expand sidebar"
                className="hidden lg:inline-flex p-1.5 rounded-lg text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <PanelLeftOpen className="h-4 w-4" />
              </button>
            )}
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className={`${sidebarCollapsed ? '' : 'lg:hidden'} font-semibold text-neutral-900 dark:text-neutral-100 whitespace-nowrap`}>
                {t('appName')}
              </span>
              <span className={`${sidebarCollapsed ? '' : 'lg:hidden'} text-neutral-400`} aria-hidden="true">
                /
              </span>
              <span className="font-medium text-neutral-800 dark:text-neutral-200 truncate">
                {activeNavLabel}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleLanguage}
              title={settings.language === 'ar' ? 'Switch to English' : 'التبديل إلى العربية'}
              aria-label={settings.language === 'ar' ? 'Switch to English' : 'التبديل إلى العربية'}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
            >
              <Languages className="h-3.5 w-3.5" />
              <span>{settings.language === 'ar' ? t('switchToEnglish') : t('switchToArabic')}</span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              title={isDarkActive ? t('themeLight') : t('themeDark')}
              aria-label={isDarkActive ? 'Switch to light theme' : 'Switch to dark theme'}
              className="p-2 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 shrink-0"
            >
              {isDarkActive ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              onClick={() => setCommandOpen(true)}
              className="hidden sm:inline-flex items-center gap-2 px-3 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
            >
              <Search className="h-3.5 w-3.5" />
              <span>{t('commandPalette')}</span>
            </button>

            <button
              type="button"
              onClick={() => setAccountOpen(true)}
              className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
            >
              <UserCheck className="h-3.5 w-3.5" />
              <span>{authUser ? authUser.displayName : 'Local'}</span>
            </button>

            <button
              type="button"
              onClick={handlePrimaryTopAction}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-neutral-900 hover:bg-neutral-800 text-white dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{primaryActionLabel}</span>
            </button>
          </div>
        </header>

        <main className="flex-1 min-h-0 overflow-y-auto bg-white dark:bg-[#212121]">{children}</main>
      </div>

      <CommandPalette
        open={commandOpen}
        onClose={() => setCommandOpen(false)}
        onOpenOnboarding={() => setOnboardingOpen(true)}
      />
      <OnboardingWizard open={onboardingOpen} onClose={() => setOnboardingOpen(false)} />
      <AccountModal open={accountOpen} onClose={() => setAccountOpen(false)} />
    </div>
  );
}
