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
import { Items } from './screens/Items';
import { ProductPage } from './screens/ProductPage';
import { Totes } from './screens/Totes';
import { LocationPage } from './screens/LocationPage';
import { Staging } from './screens/Staging';
import { ReserveList, ReservePage } from './screens/Reserve';
import { SettingsList, SettingsListsIndex } from './screens/SettingsLists';
import { Places } from './screens/Places';
import { UploadsProvider } from './media/UploadsProvider';
import { InventoryProvider } from './data/InventoryProvider';

export function App() {
  const { state } = useAuth();

  if (!isConfigured) return <NotConfigured />;
  if (state.status === 'loading') return <Loading />;
  if (state.status === 'signedOut') return <SignIn />;
  if (state.status === 'notMember') return <NotMember email={state.user.email} />;

  return (
    <UploadsProvider>
      <InventoryProvider>
        <Routes>
          <Route element={<AppShell />}>
            <Route index element={<Navigate to="/find" replace />} />
            <Route path="find" element={<Items />} />
            <Route path="items/:id" element={<ProductPage />} />
            <Route path="totes" element={<Totes />} />
            <Route path="totes/:code" element={<LocationPage kind="tote" />} />
            <Route path="staging" element={<Staging />} />
            <Route path="staging/:id" element={<LocationPage kind="staging" />} />
            <Route path="reserve" element={<ReserveList />} />
            <Route path="reserve/:id" element={<ReservePage />} />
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
            <Route path="settings" element={<Settings />} />
            <Route path="settings/lists" element={<SettingsListsIndex />} />
            <Route path="settings/lists/:key" element={<SettingsList />} />
            <Route path="settings/places" element={<Places />} />
            <Route path="settings/photo-check" element={<PhotoCheck />} />
            <Route path="*" element={<Navigate to="/find" replace />} />
          </Route>
        </Routes>
      </InventoryProvider>
    </UploadsProvider>
  );
}
