import axios from 'axios';

const isProduction = process.env.NODE_ENV === 'production';

export const API_ORIGIN =
  process.env.NEXT_PUBLIC_API_URL || (isProduction ? '' : 'http://localhost:5000');
export const API_BASE = `${API_ORIGIN}/api`;

export const api = axios.create({
  baseURL: API_BASE,
});

// إضافة التوكن تلقائياً لكل طلب
api.interceptors.request.use((config) => {
  if (typeof window !== 'undefined') {
    const token = localStorage.getItem('token');
    if (token) config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});