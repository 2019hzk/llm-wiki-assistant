"use client";

import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AlertCircle, X } from "lucide-react";
import { useCallback, useRef, useState } from "react";

import { ApiBusinessError } from "@/api/client";
import { authKeys } from "@/features/auth/queries";

interface ToastEntry {
  id: number;
  code: string;
  message: string;
}

const ERROR_CODE_LABELS: Record<string, string> = {
  UNAUTHORIZED: "登录已过期",
  INVALID_INPUT: "输入参数有误",
  VALIDATION_ERROR: "表单校验未通过",
  NOT_FOUND: "未找到对应记录",
  EXTERNAL_SERVICE_ERROR: "外部服务调用失败",
  NETWORK_ERROR: "网络连接异常",
  UNKNOWN_ERROR: "操作失败",
};

function formatQueryError(error: unknown): { code: string; message: string } {
  if (error instanceof ApiBusinessError) {
    const label = ERROR_CODE_LABELS[error.code] ?? "请求未完成";
    return { code: label, message: error.message };
  }
  if (error instanceof Error) {
    return { code: "网络连接异常", message: error.message };
  }
  return { code: "操作失败", message: String(error) };
}

export function AppQueryProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastEntry[]>([]);
  const nextIdRef = useRef(1);

  const pushErrorToast = useCallback((error: unknown, silent?: boolean) => {
    if (silent) return;
    const { code, message } = formatQueryError(error);
    const id = nextIdRef.current++;
    setToasts((prev) => [...prev.slice(-2), { id, code, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 5500);
  }, []);

  const [queryClient] = useState(() => {
    const client = new QueryClient({
      queryCache: new QueryCache({
        onError: (error, query) => {
          if (error instanceof ApiBusinessError && error.status === 401 && query.queryKey[0] !== "auth") {
            client.invalidateQueries({ queryKey: authKeys.me });
          }
          const silent = Boolean(query.meta?.silentError);
          pushErrorToast(error, silent);
        },
      }),
      mutationCache: new MutationCache({
        onError: (error, _vars, _ctx, mutation) => {
          if (error instanceof ApiBusinessError && error.status === 401) {
            client.invalidateQueries({ queryKey: authKeys.me });
          }
          const silent = Boolean(mutation.meta?.silentError);
          pushErrorToast(error, silent);
        },
      }),
      defaultOptions: {
        queries: {
          staleTime: 15_000,
          retry: 1,
          refetchOnWindowFocus: false,
        },
      },
    });
    return client;
  });

  return (
    <QueryClientProvider client={queryClient}>
      {children}

      {toasts.length > 0 && (
        <div className="fixed top-4 right-5 z-50 flex flex-col gap-2 max-w-sm pointer-events-auto">
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className="rounded-xl bg-rose-950/90 backdrop-blur-xl border border-rose-400/45 px-4 py-3 text-rose-100 shadow-2xl flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1">
                <div className="text-[11.5px] font-medium text-rose-300/90">{toast.code}</div>
                <div className="text-xs leading-relaxed break-words mt-0.5">{toast.message}</div>
              </div>
              <button
                type="button"
                aria-label="关闭提示"
                onClick={() => setToasts((prev) => prev.filter((item) => item.id !== toast.id))}
                className="text-rose-300 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </QueryClientProvider>
  );
}
