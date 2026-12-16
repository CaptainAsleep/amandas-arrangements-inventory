import { Navigate, Route, Routes } from 'react-router-dom';
import { isConfigured } from './lib/env';
import { useAuth } from './lib/auth';
import { AppShell } from './components/AppShell';
import { NotConfigured } from './screens/NotConfigured';
import { SignIn } from './screens/SignIn';
import { NotMember } from './screens/NotMember';
import { Loading } from './screens/Loading';
import { ReceiptsList } from './screens/receipts/ReceiptsList';
import { ReceiptPage } from './screens/receipts/ReceiptPage';
import { lastRoute } from './lib/resume';
import { Settings } from './screens/Settings';
import { PhotoCheck } from './screens/PhotoCheck';
import { Find } from './screens/find/Find';
import { ProductPage } from './screens/ProductPage';
import { Totes } from './screens/Totes';
import { LocationPage } from './screens/LocationPage';
import { Staging } from './screens/Staging';
import { ReserveList, ReservePage } from './screens/Reserve';
import { SettingsList, SettingsListsIndex } from './screens/SettingsLists';
import { Places } from './screens/Places';
import { Stores } from './screens/receipts/Stores';
import { Consolidate } from './screens/Consolidate';
import { ArrangementPage, ArrangementsList } from './screens/arrangements/Arrangements';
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
            <Route index element={<Navigate to={lastRoute()} replace />} />
            <Route path="find" element={<Find />} />
            <Route path="items/:id" element={<ProductPage />} />
            <Route path="totes" element={<Totes />} />
            <Route path="totes/:code" element={<LocationPage kind="tote" />} />
            <Route path="consolidate" element={<Consolidate />} />
            <Route path="staging" element={<Staging />} />
            <Route path="staging/:id" element={<LocationPage kind="staging" />} />
            <Route path="arrangements" element={<ArrangementsList />} />
            <Route path="arrangements/:id" element={<ArrangementPage />} />
            <Route path="reserve" element={<ReserveList />} />
            <Route path="reserve/:id" element={<ReservePage />} />
            <Route path="receipts" element={<ReceiptsList />} />
            <Route path="receipts/:id" element={<ReceiptPage />} />
            <Route path="settings" element={<Settings />} />
            <Route path="settings/lists" element={<SettingsListsIndex />} />
            <Route path="settings/lists/:key" element={<SettingsList />} />
            <Route path="settings/places" element={<Places />} />
            <Route path="settings/stores" element={<Stores />} />
            <Route path="settings/photo-check" element={<PhotoCheck />} />
            <Route path="*" element={<Navigate to="/find" replace />} />
          </Route>
        </Routes>
      </InventoryProvider>
    </UploadsProvider>
  );
}
