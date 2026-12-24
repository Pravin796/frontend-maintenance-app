/* eslint-disable import/no-named-as-default-member */
import axios from 'axios';
import { ENV } from '../config/env';
import { tokenStorage } from './tokenStorage';

export const api = axios.create({
  baseURL: ENV.API_URL,
  adapter: ['xhr', 'fetch'],
  timeout: 30000,
  headers: {
    'Content-Type': 'application/json',
  },
});

const SENSITIVE_KEYS = new Set([
  'password',
  'currentPassword',
  'newPassword',
  'confirmPassword',
  'temporaryPassword',
  'token',
]);

const sanitizeForLog = (payload) => {
  if (!payload || typeof payload !== 'object') return payload;
  if (Array.isArray(payload)) return payload.map(sanitizeForLog);
  return Object.fromEntries(
    Object.entries(payload).map(([k, v]) => [
      k,
      SENSITIVE_KEYS.has(k) ? '[REDACTED]' : sanitizeForLog(v),
    ])
  );
};

let onUnauthorizedCallback = null;
let onPasswordChangeRequiredCallback = null;

export const setUnauthorizedHandler = (callback) => {
  onUnauthorizedCallback = callback;
};

export const setPasswordChangeRequiredHandler = (callback) => {
  onPasswordChangeRequiredCallback = callback;
};

api.interceptors.request.use(
  async (config) => {
    try {
      const token = await tokenStorage.getToken();
      if (token) {
        config.headers.Authorization = `Bearer ${token}`;
      }
    } catch {
      // Continue request even if token lookup fails
    }

    if (__DEV__) {
      const method = (config.method || 'get').toUpperCase();
      const fullUrl = `${config.baseURL || ''}${config.url || ''}`;
      console.log(`[API Request] ${method} ${fullUrl}`, {
        params: config.params,
        data: sanitizeForLog(config.data),
      });
    }

    return config;
  },
  (error) => {
    if (__DEV__) {
      console.error('[API Request Error]', error?.message || error);
    }
    return Promise.reject(error);
  }
);

api.interceptors.response.use(
  (response) => {
    if (__DEV__) {
      const method = (response.config?.method || 'get').toUpperCase();
      const fullUrl = `${response.config?.baseURL || ''}${response.config?.url || ''}`;
      console.log(`[API Response] ${response.status} ${method} ${fullUrl}`, sanitizeForLog(response.data));
    }
    return response;
  },
  async (error) => {
    const method = (error.config?.method || 'unknown').toUpperCase();
    const fullUrl = error.config
      ? `${error.config.baseURL || ''}${error.config.url || ''}`
      : 'unknown url';
    const status = error.response?.status;

    if (__DEV__) {
      console.error(`[API Response Error] ${status || 'Error'} ${method} ${fullUrl}`, {
        message: error.message,
        data: error.response?.data,
      });
    }

    // If 401 on an authenticated endpoint (not login or register), token is expired/invalid
    if (status === 401 && !fullUrl.includes('/auth/login') && !fullUrl.includes('/auth/register')) {
      try {
        await tokenStorage.clearAuth();
      } catch {
        // Ignore storage error during cleanup
      }
      if (typeof onUnauthorizedCallback === 'function') {
        onUnauthorizedCallback(error);
      }
    } else if (
      status === 403 &&
      typeof error.response?.data?.message === 'string' &&
      error.response.data.message.toLowerCase().includes('password change required')
    ) {
      if (typeof onPasswordChangeRequiredCallback === 'function') {
        onPasswordChangeRequiredCallback(error);
      }
    }

    return Promise.reject(error);
  }
);

/**
 * User & Resident Dashboard and Payment API
 */
export const getUserDashboard = async () => {
  const response = await api.get('/users/me/dashboard');
  return response.data;
};

export const getMyProfile = async () => {
  const response = await api.get('/users/me');
  return response.data;
};

export const uploadProfilePicture = async (uri) => {
  const formData = new FormData();
  const rawFilename = uri.split('/').pop() || 'profile.jpg';
  const filename = rawFilename.includes('.') ? rawFilename : `${rawFilename}.jpg`;
  const match = /\.(\w+)$/.exec(filename);
  const ext = match ? match[1].toLowerCase() : 'jpg';
  let type = 'image/jpeg';
  if (ext === 'png') type = 'image/png';
  else if (ext === 'webp') type = 'image/webp';
  else if (ext === 'gif') type = 'image/gif';

  formData.append('file', {
    uri,
    name: filename,
    type,
  });

  const token = await tokenStorage.getToken();
  const uploadUrl = `${ENV.API_URL}/users/me/profile-picture`;

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', uploadUrl);
    xhr.timeout = 60000;

    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    }

    xhr.onload = () => {
      let data;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        data = { message: xhr.responseText };
      }

      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(data);
      } else {
        const error = new Error(
          data?.message || `Profile picture upload failed with status ${xhr.status}`
        );
        error.response = { status: xhr.status, data };
        reject(error);
      }
    };

    xhr.onerror = () => {
      reject(new Error('Network error during profile picture upload. Please check your connection.'));
    };

    xhr.ontimeout = () => {
      reject(new Error('Profile picture upload timed out. Please try again.'));
    };

    xhr.send(formData);
  });
};

export const removeProfilePicture = async () => {
  const response = await api.delete('/users/me/profile-picture');
  return response.data;
};

export const getMyPayments = async () => {
  const response = await api.get('/payments/my');
  return response.data;
};

export const getMyMaintenance = async () => {
  const response = await api.get('/maintenance/my');
  return response.data;
};

export const createPayment = async ({ amount, method = 'ONLINE' }) => {
  const response = await api.post('/payments', { amount, method });
  return response.data;
};

export const uploadImage = async (uri, folder = 'payment_proofs') => {
  const formData = new FormData();
  const rawFilename = uri.split('/').pop() || 'proof.jpg';
  const filename = rawFilename.includes('.') ? rawFilename : `${rawFilename}.jpg`;
  const match = /\.(\w+)$/.exec(filename);
  const ext = match ? match[1].toLowerCase() : 'jpg';
  let type = 'image/jpeg';
  if (ext === 'png') type = 'image/png';
  else if (ext === 'webp') type = 'image/webp';
  else if (ext === 'gif') type = 'image/gif';

  formData.append('file', {
    uri,
    name: filename,
    type,
  });

  if (folder) {
    formData.append('folder', folder);
  }

  const token = await tokenStorage.getToken();
  const uploadUrl = `${ENV.API_URL}/uploads/image`;

  console.log(`[API Request] POST ${uploadUrl}`, {
    filename,
    type,
    folder,
  });

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', uploadUrl);
    xhr.timeout = 60000;

    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    }

    // In React Native, do NOT explicitly set Content-Type for FormData.
    // React Native's native NetworkingModule will automatically set
    // 'multipart/form-data; boundary=...' with the correct boundary parameter.

    xhr.onload = () => {
      let data;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        data = { message: xhr.responseText };
      }

      console.log(`[API Response] ${xhr.status} POST ${uploadUrl}`, data);

      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(data);
      } else {
        const error = new Error(
          data?.message || `Upload failed with status ${xhr.status}`
        );
        error.response = { status: xhr.status, data };
        console.error(`[API Response Error] ${xhr.status} POST ${uploadUrl}`, {
          message: error.message,
          data,
        });
        reject(error);
      }
    };

    xhr.onerror = (e) => {
      console.error('[API Request Error] Upload network error', e);
      const error = new Error('Network error during image upload. Please check your connection.');
      reject(error);
    };

    xhr.ontimeout = () => {
      console.error('[API Request Error] Upload timed out');
      const error = new Error('Image upload timed out. Please try again.');
      reject(error);
    };

    xhr.send(formData);
  });
};

export const updatePaymentProof = async (paymentId, { transactionReference, screenshotUrl, screenshotPublicId }) => {
  const response = await api.patch(`/payments/${paymentId}/proof`, {
    transactionReference,
    screenshotUrl,
    screenshotPublicId,
  });
  return response.data;
};

/**
 * Submit payment proof (Screenshot + UTR / Transaction Reference in a single multipart request)
 * POST /api/payments/{id}/submit-proof
 */
export const submitPaymentProof = async (paymentId, { transactionReference, imageUri }) => {
  const formData = new FormData();
  formData.append('transactionReference', transactionReference);

  if (imageUri) {
    const rawFilename = imageUri.split('/').pop() || 'proof.jpg';
    const filename = rawFilename.includes('.') ? rawFilename : `${rawFilename}.jpg`;
    const match = /\.(\w+)$/.exec(filename);
    const ext = match ? match[1].toLowerCase() : 'jpg';
    let type = 'image/jpeg';
    if (ext === 'png') type = 'image/png';
    else if (ext === 'webp') type = 'image/webp';
    else if (ext === 'gif') type = 'image/gif';

    formData.append('file', {
      uri: imageUri,
      name: filename,
      type,
    });
  }

  const token = await tokenStorage.getToken();
  const endpointUrl = `${ENV.API_URL}/payments/${paymentId}/submit-proof`;

  console.log(`[API Request] POST ${endpointUrl}`, {
    paymentId,
    transactionReference,
    imageUri,
  });

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', endpointUrl);
    xhr.timeout = 60000;

    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    }

    // In React Native, do NOT explicitly set Content-Type for FormData.
    // React Native's native NetworkingModule will automatically set
    // 'multipart/form-data; boundary=...' with the correct boundary parameter.

    xhr.onload = () => {
      let data;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        data = { message: xhr.responseText };
      }

      console.log(`[API Response] ${xhr.status} POST ${endpointUrl}`, data);

      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(data);
      } else {
        const error = new Error(
          data?.message || `Submission failed with status ${xhr.status}`
        );
        error.response = { status: xhr.status, data };
        console.error(`[API Response Error] ${xhr.status} POST ${endpointUrl}`, {
          message: error.message,
          data,
        });
        reject(error);
      }
    };

    xhr.onerror = (e) => {
      console.error('[API Request Error] Submit proof network error', e);
      const error = new Error('Network error during proof submission. Please check your connection.');
      reject(error);
    };

    xhr.ontimeout = () => {
      console.error('[API Request Error] Submit proof timed out');
      const error = new Error('Proof submission timed out. Please try again.');
      reject(error);
    };

    xhr.send(formData);
  });
};

export const createCashPaymentRequest = async ({ amount, roomId }) => {
  const payload = { amount };
  if (roomId != null) {
    payload.roomId = roomId;
  }
  const response = await api.post('/cash-payments', payload);
  return response.data;
};

export const getMyCashRequests = async () => {
  const response = await api.get('/cash-payments/my');
  return response.data;
};

export const userApi = {
  getUserDashboard,
  getMyPayments,
  getMyMaintenance,
  createPayment,
  uploadImage,
  updatePaymentProof,
  submitPaymentProof,
  createCashPaymentRequest,
  getMyCashRequests,
};

/**
 * Admin Dashboard API
 */
export const getAdminDashboard = async () => {
  const response = await api.get('/admin/dashboard');
  return response.data;
};

/**
 * Cash Payment Requests API
 */
export const getPendingCashRequests = async () => {
  const response = await api.get('/cash-payments/admin/pending');
  return response.data;
};

export const getAllCashRequestsAdmin = async () => {
  const response = await api.get('/cash-payments/admin/all');
  return response.data;
};

export const getAllRejectedCashRequests = async () => {
  const response = await api.get('/cash-payments/admin/rejected');
  return response.data;
};

export const verifyCashRequest = async (requestId, payload) => {
  const response = await api.post(`/cash-payments/${requestId}/verify`, payload);
  return response.data;
};

export const rejectCashRequest = async (requestId, adminNote) => {
  const response = await api.post(`/cash-payments/${requestId}/reject`, null, {
    params: adminNote ? { adminNote } : undefined,
  });
  return response.data;
};

export const getCashRequestById = async (requestId) => {
  const response = await api.get(`/cash-payments/${requestId}`);
  return response.data;
};

export const getCashRequestsByRoom = async (roomId) => {
  const response = await api.get(`/cash-payments/room/${roomId}`);
  return response.data;
};

/**
 * Online Payments API
 */
export const getPendingOnlinePayments = async () => {
  const response = await api.get('/payments/admin/pending');
  return response.data;
};

export const getVerifiedPayments = async () => {
  const response = await api.get('/payments/admin/verified');
  return response.data;
};

export const getAllPaymentsAdmin = async () => {
  const response = await api.get('/payments/admin/all');
  return response.data;
};

export const getAllRejectedPayments = async () => {
  const response = await api.get('/payments/admin/rejected');
  return response.data;
};

export const verifyOnlinePayment = async (paymentId) => {
  const response = await api.put(`/payments/${paymentId}/verify`);
  return response.data;
};

export const rejectOnlinePayment = async (paymentId) => {
  const response = await api.post(`/payments/${paymentId}/reject`);
  return response.data;
};

export const getPaymentById = async (paymentId) => {
  const response = await api.get(`/payments/${paymentId}`);
  return response.data;
};

export const getPaymentsByRoom = async (roomId) => {
  const response = await api.get(`/payments/room/${roomId}`);
  return response.data;
};

/**
 * Payment Allocations API
 */
export const createPaymentAllocation = async (payload) => {
  const response = await api.post('/payment-allocations', payload);
  return response.data;
};

export const getAllocationsByPayment = async (paymentId) => {
  const response = await api.get(`/payment-allocations/payment/${paymentId}`);
  return response.data;
};

export const getAllocationsByMaintenance = async (maintenanceId) => {
  const response = await api.get(`/payment-allocations/maintenance/${maintenanceId}`);
  return response.data;
};

/**
 * Maintenance API
 */
export const getMaintenanceByRoom = async (roomId) => {
  const response = await api.get(`/maintenance/room/${roomId}`);
  return response.data;
};

export const getMaintenanceByRoomAndMonth = async (roomId, billingMonth) => {
  const response = await api.get(`/maintenance/room/${roomId}/month/${billingMonth}`);
  return response.data;
};

export const createMaintenance = async ({ roomId, billingMonth }) => {
  const response = await api.post('/maintenance', { roomId, billingMonth });
  return response.data;
};

/**
 * Rooms API
 */
export const getAllRooms = async () => {
  const response = await api.get('/rooms');
  return response.data;
};

export const getRoomById = async (roomId) => {
  const response = await api.get(`/rooms/id/${roomId}`);
  return response.data;
};

export const getRoomByNumber = async (roomNumber) => {
  const response = await api.get(`/rooms/${roomNumber}`);
  return response.data;
};

export const createRoom = async ({ roomNumber, maintenanceExempt = false }) => {
  const response = await api.post('/rooms', { roomNumber, maintenanceExempt });
  return response.data;
};

export const updateRoomExemption = async (roomId, maintenanceExempt) => {
  const response = await api.patch(`/rooms/${roomId}/exemption`, null, {
    params: { maintenanceExempt },
  });
  return response.data;
};

/**
 * Resident & User Administration API (Admin only)
 */
export const getAllResidents = async () => {
  const response = await api.get('/admin/users');
  return response.data;
};

export const getResidentByRoomId = async (roomId) => {
  const response = await api.get(`/admin/users/room/${roomId}`);
  return response.data;
};

export const resetResidentPassword = async (userId) => {
  const response = await api.post(`/admin/users/${userId}/reset-password`);
  return response.data;
};

/**
 * Notifications & Push Tokens API
 */
export const getMyNotifications = async () => {
  const response = await api.get('/notifications/my');
  return response.data;
};

export const getUnreadNotificationCount = async () => {
  const response = await api.get('/notifications/unread-count');
  return response.data;
};

export const markNotificationAsRead = async (id) => {
  const response = await api.patch(`/notifications/${id}/read`);
  return response.data;
};

export const markAllNotificationsAsRead = async () => {
  const response = await api.patch('/notifications/mark-all-read');
  return response.data;
};

export const registerPushToken = async (pushToken, deviceType) => {
  const response = await api.post('/notifications/push-token', {
    pushToken,
    deviceType,
  });
  return response.data;
};

export const removePushToken = async (pushToken) => {
  const response = await api.delete('/notifications/push-token', {
    params: { token: pushToken },
  });
  return response.data;
};

export const sendAdminNotification = async ({
  title,
  message,
  category = 'ANNOUNCEMENT',
  targetType = 'ALL_RESIDENTS',
  targetUserId = null,
  targetRoomId = null,
}) => {
  const response = await api.post('/admin/notifications', {
    title,
    message,
    category,
    targetType,
    targetUserId,
    targetRoomId,
  });
  return response.data;
};

export const getAdminNotificationHistory = async () => {
  const response = await api.get('/admin/notifications');
  return response.data;
};

export const adminApi = {
  getAdminDashboard,
  getPendingCashRequests,
  getAllCashRequestsAdmin,
  getAllRejectedCashRequests,
  verifyCashRequest,
  rejectCashRequest,
  getCashRequestById,
  getCashRequestsByRoom,
  getPendingOnlinePayments,
  getVerifiedPayments,
  getAllPaymentsAdmin,
  getAllRejectedPayments,
  verifyOnlinePayment,
  rejectOnlinePayment,
  getPaymentById,
  getPaymentsByRoom,
  createPaymentAllocation,
  getAllocationsByPayment,
  getAllocationsByMaintenance,
  getMaintenanceByRoom,
  getMaintenanceByRoomAndMonth,
  createMaintenance,
  getAllRooms,
  getRoomById,
  getRoomByNumber,
  createRoom,
  updateRoomExemption,
  getAllResidents,
  getResidentByRoomId,
  resetResidentPassword,
  sendAdminNotification,
  getAdminNotificationHistory,
};

