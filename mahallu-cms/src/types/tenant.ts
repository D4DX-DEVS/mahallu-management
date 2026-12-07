import type { LegacyTenantType, TenantType } from '@/constants/tenantTypes';

export interface Tenant {
  id: string;
  name: string;
  nameMl?: string;
  code: string;
  type: TenantType | LegacyTenantType;
  since: string;
  location: string;
  locationMl?: string;
  address: {
    state?: string;
    district?: string;
    pinCode?: string;
    postOffice?: string;
    lsgName?: string;
    village?: string;
  };
  logo?: string;
  contact?: { phone?: string; email?: string };
  status: 'active' | 'suspended' | 'inactive';
  subscription: {
    plan?: string;
    startDate?: string;
    endDate?: string;
    isActive?: boolean;
  };
  settings: {
    varisangyaAmount?: number;
    varisangyaGrades?: Array<{
      name: string;
      amount: number;
    }>;
    educationOptions?: string[];
    areaOptions?: string[];
    features?: Record<string, boolean>;
  };
  createdAt: string;
  updatedAt: string;
  userCount?: number;
  /** Staff accounts with two-factor sign-in on (super admin list only). */
  twoFactorCount?: number;
}

export interface TenantStats {
  users: number;
  families: number;
  members: number;
}
