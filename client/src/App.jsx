import { BrowserRouter, Routes, Route, Outlet, Navigate, useSearchParams } from 'react-router-dom';
import GamePage               from './pages/GamePage';
import HexmapPage             from './pages/HexmapPage';
import BattlemapPage          from './pages/BattlemapPage';
import CreateHubPage          from './pages/CreateHubPage';
import LibraryPage            from './pages/LibraryPage';
import HexmapEditorPage       from './pages/HexmapEditorPage';
import Voxel3DPage            from './pages/Voxel3DPage';
import SettlementPage         from './pages/SettlementPage';
import LoginPage              from './pages/LoginPage';
import ResetPasswordPage      from './pages/ResetPasswordPage';
import FactionPage            from './pages/FactionPage';
import EntryEditorPage        from './pages/EntryEditorPage';
import AdventurePage          from './pages/AdventurePage';
import AdventureViewPage      from './pages/AdventureViewPage';
import PublicDocPage          from './pages/PublicDocPage';
import PlayAdventuresPage     from './pages/PlayAdventuresPage';
import SessionPage            from './pages/SessionPage';
import EncounterTablePage     from './pages/EncounterTablePage';
import FragmentPage           from './pages/FragmentPage';
import DocumentPage           from './pages/DocumentPage';
import Navbar                 from './components/NavBar';
import ProtectedRoute         from './components/ProtectedRoute';
import { AuthProvider }       from './lib/AuthContext';

// Articles are now documents (same ids): old links open the document editor
function ArticleRedirect() {
  const [params] = useSearchParams();
  const id = params.get('id');
  return <Navigate to={id ? `/create/document?id=${id}` : '/create/document'} replace />;
}

function Layout() {
  return (
    <>
      <Navbar />
      <Outlet />
    </>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Routes>
          <Route element={<Layout />}>
            <Route path="/"                          element={<GamePage />} />
            <Route path="/hexmap"                    element={<HexmapPage />} />
            <Route path="/login"                     element={<LoginPage />} />
            <Route path="/reset-password"            element={<ResetPasswordPage />} />
            <Route path="/a/:id"                     element={<AdventureViewPage />} />
            <Route path="/d/:id"                     element={<PublicDocPage />} />

            <Route element={<ProtectedRoute />}>
              <Route path="/article"                   element={<ArticleRedirect />} />
              <Route path="/create"                    element={<CreateHubPage />} />
              <Route path="/create/battlemap"          element={<BattlemapPage />} />
              <Route path="/create/article"            element={<ArticleRedirect />} />
              <Route path="/create/hexmap"             element={<HexmapEditorPage />} />
              <Route path="/create/voxel3d"           element={<Voxel3DPage />} />
              <Route path="/create/settlement"        element={<SettlementPage />} />
              <Route path="/create/faction"            element={<FactionPage />} />
              <Route path="/create/creature"           element={<EntryEditorPage key="creature" kind="creature" />} />
              <Route path="/create/item"               element={<EntryEditorPage key="item" kind="item" />} />
              <Route path="/create/spell"              element={<EntryEditorPage key="spell" kind="spell" />} />
              <Route path="/create/adventure"          element={<AdventurePage />} />
              <Route path="/create/encounter"          element={<EncounterTablePage />} />
              <Route path="/create/fragment"           element={<FragmentPage />} />
              <Route path="/create/document"           element={<DocumentPage />} />
              <Route path="/play"                      element={<PlayAdventuresPage />} />
              <Route path="/play/session/:id"          element={<SessionPage />} />
              <Route path="/library"                  element={<LibraryPage />} />
            </Route>
          </Route>
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
