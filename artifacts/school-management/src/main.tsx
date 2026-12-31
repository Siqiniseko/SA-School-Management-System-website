import React from "react";
import { createRoot } from "react-dom/client";
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { getGetMeQueryKey, setBaseUrl } from "@workspace/api-client-react";
import { apiBaseUrl } from "@/lib/api-url";
import { isLoggedOutError, setStoredAuthToken } from "@/lib/auth";
import App from "./App";
import "./index.css";

setBaseUrl(apiBaseUrl || null);

// When the login has expired, go back to the login page instead of showing empty pages.
function handleError(error: unknown) {
  if (!isLoggedOutError(error) || !window.localStorage.getItem("sa-school-auth-token")) return;
  setStoredAuthToken(null);
  queryClient.setQueryData(getGetMeQueryKey(), null);
}

const queryClient: QueryClient = new QueryClient({
  queryCache: new QueryCache({ onError: handleError }),
  mutationCache: new MutationCache({
    onError: handleError,
    // One change can affect several pages (a payment changes fees and dashboards), so refresh them all.
    onSuccess: () => {
      void queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] !== getGetMeQueryKey()[0] });
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 30000,
      retry: (count, error) => !isLoggedOutError(error) && count < 2,
    },
  },
});

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}>
    <App />
  </QueryClientProvider>
);
