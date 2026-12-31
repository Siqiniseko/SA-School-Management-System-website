import React, { createContext, useContext, ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError, User, useGetMe, useLogin, getGetMeQueryKey, setAuthTokenGetter } from "@workspace/api-client-react";

interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  login: ReturnType<typeof useLogin>["mutateAsync"];
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | null>(null);
const AUTH_TOKEN_STORAGE_KEY = "sa-school-auth-token";

function getStoredAuthToken(): string | null {
  return window.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
}

export function setStoredAuthToken(token: string | null): void {
  if (token) {
    window.localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, token);
  } else {
    window.localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
  }
}

setAuthTokenGetter(getStoredAuthToken);

export const isLoggedOutError = (error: unknown) => error instanceof ApiError && error.status === 401;

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const { data: user, isLoading } = useGetMe<User | null>({
    query: {
      queryKey: getGetMeQueryKey(),
      enabled: !!getStoredAuthToken(),
      // The free server can take a minute to wake up. Keep trying unless the login is really invalid.
      retry: (count, error) => !isLoggedOutError(error) && count < 5,
      refetchOnWindowFocus: false,
    },
  });

  const loginMutation = useLogin();

  const handleLogin: typeof loginMutation.mutateAsync = async (...args) => {
    const result = await loginMutation.mutateAsync(...args);
    // Start clean, so nothing from the previous user is shown
    queryClient.clear();
    setStoredAuthToken(result.token);
    queryClient.setQueryData(getGetMeQueryKey(), result.user);
    return result;
  };

  const handleLogout = () => {
    setStoredAuthToken(null);
    queryClient.setQueryData(getGetMeQueryKey(), null);
    queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== getGetMeQueryKey()[0] });
  };

  return (
    <AuthContext.Provider value={{ user: user ?? null, isLoading, login: handleLogin, logout: handleLogout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
