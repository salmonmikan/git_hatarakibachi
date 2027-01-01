import { Routes, Route } from "react-router-dom";
import Login from "./pages/Login";
import AdminLayout from "./components/Layout/AdminLayout.jsx";
import ExternalTools from "./pages/ExternalTools.jsx";
import Dashboard from "./pages/DashBoard.jsx";
import AdminMembers from "./pages/AdminMembers.jsx";
import MemberEditModal from "./components/Modal/MemberEditModal.jsx";
import AdminCredits from "./pages/AdminCredits.jsx";
import CreditEditModal from "./components/Modal/CreditEditModal.jsx";
import AdminUpdateInfo from "./pages/AdminUpdateInfo.jsx";
import UpdateInfoEditModal from "./components/Modal/UpdateInfoEditModal.jsx";
import AdminMemberFees from "./pages/AdminMemberFees.jsx";

import RequireAuth from "./components/RequireAuth";
import NotFound from '@src/components/NotFound.jsx';
import AnalyticsEmbed from "./components/AnalyticsEmbed.jsx";

export default function AdminApp() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />

      <Route element={<RequireAuth />}>
        {/* AdminLayoutは管理画面の共通レイアウトコンポーネント */}
        <Route element={<AdminLayout />}>
          <Route index element={<Dashboard />} />
          <Route path="members" element={<AdminMembers />}>
            <Route path=":id" element={<MemberEditModal />} />
          </Route>
          <Route path="credits" element={<AdminCredits />}>
            <Route path=":id" element={<CreditEditModal />} />
            {/* <Route path="new" element={<CreditEditModal />} /> */}
          </Route>
          <Route path="update-info" element={<AdminUpdateInfo />}>
            <Route path=":id" element={<UpdateInfoEditModal />} />
          </Route>
          <Route path="member-fees" element={<AdminMemberFees />} />
          <Route path="tools" element={<ExternalTools />} />
          <Route path="analytics" element={<AnalyticsEmbed />} />
        </Route>
      </Route>

      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
