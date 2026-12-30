import React from 'react';
import { Routes, Route } from 'react-router-dom';
import useAuth from '../hooks/useAuth.js';
import useSync from '../hooks/useSync.js';
import AppShell from '../components/layout/AppShell.jsx';
import AuthLayout from '../components/layout/AuthLayout.jsx';
import Dashboard from '../pages/Dashboard.jsx';
import Products from '../pages/Products.jsx';
import AddProduct from '../pages/AddProduct.jsx';
import ScanProduct from '../pages/ScanProduct.jsx';
import ExpiryTracker from '../pages/ExpiryTracker.jsx';
import UdhaarBook from '../pages/UdhaarBook.jsx';
import Orders from '../pages/Orders.jsx';
import MyStore from '../pages/MyStore.jsx';
import RepeatCustomers from '../pages/RepeatCustomers.jsx';
import Settings from '../pages/Settings.jsx';
import Login from '../pages/Login.jsx';
import Register from '../pages/Register.jsx';
import PublicStorefront from '../pages/PublicStorefront.jsx';

export default function AppRoutes() {
  const { storeId, isAuthenticated } = useAuth();
  const sync = useSync(storeId, isAuthenticated);

  return (
    <Routes>
      {/* Dedicated auth shell — zero dashboard sidebar, bottom nav, or sync controls */}
      <Route
        path="/login"
        element={
          <AuthLayout variant="single">
            <Login />
          </AuthLayout>
        }
      />
      <Route
        path="/register"
        element={
          <AuthLayout variant="single">
            <Register />
          </AuthLayout>
        }
      />
      {/* Public customer-facing storefront (no admin sidebar) */}
      <Route path="/shop/:storeId" element={<PublicStorefront />} />

      {/* Main store operations shell */}
      <Route
        path="*"
        element={
          <AppShell sync={sync}>
            <Routes>
              <Route path="/" element={<Dashboard sync={sync} />} />
              <Route path="/products" element={<Products sync={sync} />} />
              <Route path="/add-product" element={<AddProduct sync={sync} />} />
              <Route path="/scan" element={<ScanProduct sync={sync} />} />
              <Route path="/expiry" element={<ExpiryTracker sync={sync} />} />
              <Route path="/udhaar" element={<UdhaarBook sync={sync} />} />
              <Route path="/orders" element={<Orders sync={sync} />} />
              <Route path="/store" element={<MyStore sync={sync} />} />
              <Route path="/repeat-customers" element={<RepeatCustomers sync={sync} />} />
              <Route path="/settings" element={<Settings sync={sync} />} />
              <Route path="*" element={<Dashboard sync={sync} />} />
            </Routes>
          </AppShell>
        }
      />
    </Routes>
  );
}
