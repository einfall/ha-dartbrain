import React from 'react';
import { AppNotificationsProvider } from './components/AppNotifications';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { Center, Loader, MantineProvider } from '@mantine/core';
import { deferredComponent } from './components/DeferredComponent';
import { LayoutEditorProvider } from './layout/LayoutEditorContext';
import { appCssVariables, appTheme } from './layout/appTheme';
import { DEFAULT_APP_COLOR_SCHEME, appColorSchemeManager } from './layout/appColorScheme';
import { applyAppZoom, loadAppZoom } from './layout/appZoom';
import { startCameraDiagnostics } from './lib/cameraDiagnostics';
import '@mantine/core/styles.css';
import 'react-grid-layout/css/styles.css';
import 'react-resizable/css/styles.css';
import './index.css';
import './layout/lightThemes.css';

startCameraDiagnostics();
window.addEventListener('hashchange', startCameraDiagnostics);
const root = ReactDOM.createRoot(document.getElementById('root')!);
const scorer = window.location.pathname.startsWith('/scorer');
document.documentElement.dataset.app = scorer ? 'scorer' : 'frontend';
// Both browser-level presentation preferences are per application, and both are read from the path
// rather than from anything React knows. index.html has already applied the colour scheme so the
// first paint is the right one; the manager below is what keeps it and what the settings menu sets.
const appTarget = scorer ? 'scorer' : 'frontend';
applyAppZoom(appTarget, loadAppZoom(appTarget));
const colorSchemeManager = appColorSchemeManager(appTarget);

// The scoring device is a sibling of the gaming frontend, not a route inside it: it must not share
// App's socket, its match state or its navigation effects (which would bounce it straight home).
// It is also mounted outside StrictMode, because the vision runtime it grows in phase 5 owns a
// camera stream and a motion detector, and a double mount would start two of each.
if (scorer) {
  const ScorerApp = deferredComponent(async () => ({ default: (await import('./ScorerApp')).ScorerApp }), 'Kamera wird geladen …');
  root.render(
    <MantineProvider
      theme={appTheme}
      cssVariablesResolver={appCssVariables}
      defaultColorScheme={DEFAULT_APP_COLOR_SCHEME}
      colorSchemeManager={colorSchemeManager}
    >
      <React.Suspense fallback={<Center h="100dvh"><Loader aria-label="Loading camera" /></Center>}>
        <AppNotificationsProvider><ScorerApp /></AppNotificationsProvider>
      </React.Suspense>
    </MantineProvider>,
  );
} else {
  const App = deferredComponent(async () => ({ default: (await import('./App')).App }), 'DartBrain wird geladen …');
  root.render(
    <MantineProvider
      theme={appTheme}
      cssVariablesResolver={appCssVariables}
      defaultColorScheme={DEFAULT_APP_COLOR_SCHEME}
      colorSchemeManager={colorSchemeManager}
    >
      <React.StrictMode>
        <LayoutEditorProvider>
          <BrowserRouter>
            <AppNotificationsProvider><App /></AppNotificationsProvider>
          </BrowserRouter>
        </LayoutEditorProvider>
      </React.StrictMode>
    </MantineProvider>,
  );
}
