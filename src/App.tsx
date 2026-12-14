import { Navigate, Route, Routes } from 'react-router-dom';
import { isConfigured } from './lib/env';
import { useAuth } from './lib/auth';
import { AppShell } from './components/AppShell';
import { NotConfigured } from './screens/NotConfigured';
import { SignIn } from './screens/SignIn';
import { NotMember } from './screens/NotMember';
import { Loading } from './screens/Loading';
import { Placeholder } from './screens/Placeholder';
import { Settings } from './screens/Settings';
import { PhotoCheck } from './screens/PhotoCheck';
import { UploadsProvider } from './media/UploadsProvider';

export function App() {
  const { state } = useAuth();

  if (!isConfigured) return <NotConfigured />;
  if (state.status === 'loading') return <Loading />;
  if (state.status === 'signedOut') return <SignIn />;
  if (state.status === 'notMember') return <NotMember email={state.user.email} />;

  return (
    <UploadsProvider>
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<Navigate to="/find" replace />} />
        <Route
          path="find"
          element={
            <Placeholder
              title="Find"
              milestone="M5"
              items={[
                'Search by color, season, type, product and tote',
                'Grouped by season, then color, then type',
                'Photos, totals and every location for each piece',
              ]}
            />
          }
        />
        <Route
          path="totes"
          element={
            <Placeholder
              title="Totes"
              milestone="M3"
              items={['Every tote with its photo, place and fullness', 'Open a tote to see its contents', 'Quick switching between open totes']}
            />
          }
        />
        <Route
          path="receipts"
          element={
            <Placeholder
              title="Receipts"
              milestone="M4"
              items={['Capture a receipt once and keep the original', 'Work the checklist in any order and resume later', 'Inventory, Supplies or Personal for each line']}
            />
          }
        />
        <Route
          path="staging"
          element={
            <Placeholder
              title="Staging"
              milestone="M3"
              items={['Named temporary places such as the sorting table', 'Everything currently staged, ready for final placement']}
            />
          }
        />
        <Route path="settings" element={<Settings />} />
        <Route path="settings/photo-check" element={<PhotoCheck />} />
        <Route path="*" element={<Navigate to="/find" replace />} />
      </Route>
    </Routes>
    </UploadsProvider>
  );
}
