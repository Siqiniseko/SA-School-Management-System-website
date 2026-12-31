import React from "react";
import { AuthProvider } from "@/lib/auth";
import { Toaster } from "@/components/ui/toaster";
import AppRoutes from "./AppRoutes";

export default function App() {
  return (
    <AuthProvider>
      <AppRoutes />
      <Toaster />
    </AuthProvider>
  );
}
