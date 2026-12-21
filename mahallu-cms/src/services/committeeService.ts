import api, { asList } from './api';
import { Committee, CommitteeOfficeBearer } from '@/types';

export const committeeService = {
  getAll: async (params?: {
    status?: string;
    search?: string;
    page?: number;
    limit?: number;
    expiring?: string;
  }) => {
    const response = await api.get<{ success: boolean; data: Committee[]; pagination?: any }>('/committees', {
      params,
    });
    // Handle both paginated and non-paginated responses
    if (response.data.pagination) {
      return { data: asList(response.data.data), pagination: response.data.pagination };
    }
    return { data: asList(response.data.data), pagination: null };
  },

  getById: async (id: string) => {
    const response = await api.get<{ success: boolean; data: Committee }>(`/committees/${id}`);
    return response.data.data;
  },

  getMeetings: async (id: string) => {
    const response = await api.get<{ success: boolean; data: any[] }>(`/committees/${id}/meetings`);
    return asList(response.data.data);
  },

  create: async (committeeData: Partial<Committee>) => {
    const response = await api.post<{ success: boolean; data: Committee }>('/committees', committeeData);
    return response.data.data;
  },

  update: async (id: string, committeeData: Partial<Committee>) => {
    const response = await api.put<{ success: boolean; data: Committee }>(`/committees/${id}`, committeeData);
    return response.data.data;
  },

  /** The Mahallu's governing committee, or null when it has not been set up yet. */
  getMahallu: async () => {
    const response = await api.get<{ success: boolean; data: Committee | null }>('/committees/mahallu');
    return response.data.data;
  },

  saveMahallu: async (data: Partial<Omit<Committee, 'officeBearers'>> & { officeBearers: CommitteeOfficeBearer[] }) => {
    const response = await api.put<{ success: boolean; data: Committee }>('/committees/mahallu', data);
    return response.data.data;
  },

  /** The current committee becomes a past term and a new term starts. */
  startNewMahalluTerm: async (data: {
    name?: string;
    nameMl?: string;
    termStartDate: string;
    termEndDate?: string;
    previousTermEndDate?: string;
    copyOfficeBearers: boolean;
  }) => {
    const response = await api.post<{ success: boolean; data: Committee }>('/committees/mahallu/new-term', data);
    return response.data.data;
  },

  /** Earlier Mahallu committee terms, newest first. */
  getMahalluHistory: async () => {
    const response = await api.get<{ success: boolean; data: Committee[] }>('/committees/mahallu/history');
    return asList(response.data.data);
  },

  savePastMahallu: async (
    id: string | null,
    data: Partial<Omit<Committee, 'officeBearers'>> & { officeBearers: CommitteeOfficeBearer[] }
  ) => {
    const response = id
      ? await api.put<{ success: boolean; data: Committee }>(`/committees/mahallu/history/${id}`, data)
      : await api.post<{ success: boolean; data: Committee }>('/committees/mahallu/history', data);
    return response.data.data;
  },

  deletePastMahallu: async (id: string) => {
    const response = await api.delete<{ success: boolean; message: string }>(`/committees/mahallu/history/${id}`);
    return response.data;
  },

  delete: async (id: string) => {
    const response = await api.delete<{ success: boolean; message: string }>(`/committees/${id}`);
    return response.data;
  },
};
