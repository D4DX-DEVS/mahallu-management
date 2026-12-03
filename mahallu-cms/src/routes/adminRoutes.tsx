import { ROUTES } from '@/constants/routes';
import TenantsList from '@/features/admin/pages/TenantsList';
import DemoRequestsList from '@/features/admin/pages/DemoRequestsList';
import CreateTenant from '@/features/admin/pages/CreateTenant';
import TenantDetails from '@/features/admin/pages/TenantDetails';
import EditTenant from '@/features/admin/pages/EditTenant';
import MahallMain from '@/features/admin/pages/MahallMain';
import MahallUsersList from '@/features/users/pages/MahallUsersList';
import CreateMahallUser from '@/features/users/pages/CreateMahallUser';
import EditMahallUser from '@/features/users/pages/EditMahallUser';
import UserDetail from '@/features/users/pages/UserDetail';
import SurveyUsersList from '@/features/users/pages/SurveyUsersList';
import CreateSurveyUser from '@/features/users/pages/CreateSurveyUser';
import EditSurveyUser from '@/features/users/pages/EditSurveyUser';
import InstituteUsersList from '@/features/users/pages/InstituteUsersList';
import CreateInstituteUser from '@/features/users/pages/CreateInstituteUser';
import EditInstituteUser from '@/features/users/pages/EditInstituteUser';
import AllUsersList from '@/features/users/pages/AllUsersList';
import SelectUserType from '@/features/users/pages/SelectUserType';
import CertificatesList from '@/features/certificates/pages/CertificatesList';
import ChangeRequestsList from '@/features/admin/pages/ChangeRequestsList';
import DataQualityPage from '@/features/admin/pages/DataQualityPage';
import AdminCategoriesList from '@/features/admin/pages/CategoriesList';
import AdminCategoryDetail from '@/features/admin/pages/CategoryDetail';
import UserGuide from '@/features/guide/pages/UserGuide';
import VideoGuide from '@/features/guide/pages/VideoGuide';
import GuideContentList from '@/features/guide/pages/admin/GuideContentList';
import GuideChapterEditor from '@/features/guide/pages/admin/GuideChapterEditor';
import VideoGuideAdmin from '@/features/guide/pages/admin/VideoGuideAdmin';
import { route, superAdminRoute } from './routeHelpers';

export const adminRoutes = [
  // Tenants (super admin only)
  superAdminRoute('/admin/tenants', <TenantsList />),
  superAdminRoute('/admin/tenants/create', <CreateTenant />, { label: 'New Tenant' }),
  superAdminRoute('/admin/tenants/:id', <TenantDetails />),
  superAdminRoute('/admin/tenants/:id/edit', <EditTenant />),

  // ZAAD requests from the public landing page (super admin only)
  superAdminRoute(ROUTES.DEMO_REQUESTS, <DemoRequestsList />),

  // Mahall main
  route(ROUTES.MAHALL_MAIN, <MahallMain />),

  // Mahall users
  route(ROUTES.USERS.MAHALL, <MahallUsersList />),
  route(ROUTES.USERS.CREATE_MAHALL, <CreateMahallUser />, {}, { label: 'New Mahall User' }),
  route('/users/mahall/:id/edit', <EditMahallUser />),
  route('/users/mahall/:id', <UserDetail />),

  // Survey users
  route(ROUTES.USERS.SURVEY, <SurveyUsersList />),
  route('/users/survey/create', <CreateSurveyUser />, {}, { label: 'New Survey User' }),
  route('/users/survey/:id/edit', <EditSurveyUser />),
  route('/users/survey/:id', <UserDetail />),

  // Institute users
  route(ROUTES.USERS.INSTITUTE, <InstituteUsersList />),
  route('/users/institute/create', <CreateInstituteUser />, {}, { label: 'New Institute User' }),
  route('/users/institute/:id/edit', <EditInstituteUser />),
  route('/users/institute/:id', <UserDetail />),

  // All users (super admin only)
  superAdminRoute('/admin/users', <AllUsersList />),
  superAdminRoute('/admin/users/create', <SelectUserType />, { label: 'Select User Type' }),
  superAdminRoute('/admin/users/:id', <UserDetail />),
  superAdminRoute('/admin/users/:id/edit', <EditMahallUser />),

  // Certificates
  route(ROUTES.CERTIFICATES.LIST, <CertificatesList />),

  // Change Requests
  route(ROUTES.CHANGE_REQUESTS, <ChangeRequestsList />),

  // Data Quality
  route('/admin/data-quality', <DataQualityPage />),

  // Categories (super admin only, matching the backend's superAdminOnly guard)
  superAdminRoute('/admin/categories', <AdminCategoriesList />),
  superAdminRoute('/admin/categories/:id', <AdminCategoryDetail />),

  // User guide (Malayalam) for the Mahallu admin
  route(ROUTES.GUIDE, <UserGuide />, { allowedRoles: ['mahall'] }, { label: 'User guide' }),
  route(`${ROUTES.GUIDE}/:chapterId`, <UserGuide />, { allowedRoles: ['mahall'] }),
  route(ROUTES.VIDEO_GUIDE, <VideoGuide />, { allowedRoles: ['mahall'] }, { label: 'Video guide' }),

  // Managing the user guide and the video guide (super admin only, matching the API)
  superAdminRoute(ROUTES.ADMIN_GUIDE.CONTENT, <GuideContentList />, { label: 'Guide content' }),
  superAdminRoute(`${ROUTES.ADMIN_GUIDE.CONTENT}/:chapterId`, <GuideChapterEditor />),
  superAdminRoute(ROUTES.ADMIN_GUIDE.VIDEOS, <VideoGuideAdmin />, { label: 'Guide videos' }),
];
