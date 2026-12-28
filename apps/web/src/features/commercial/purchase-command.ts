import { useMutation } from "@tanstack/react-query";
import { useRef } from "react";
import { commercialWrite } from "./commercial-api";

export function usePurchaseCommand(org: string, endpoint: string, method: "POST" | "PATCH" | "PUT", complete: (id: string) => void) {
  const previous = useRef<{ request: string; key: string } | null>(null);
  return useMutation({
    mutationFn: (input: object) => {
      const request = JSON.stringify(input);
      if (previous.current?.request !== request) previous.current = { request, key: crypto.randomUUID() };
      return commercialWrite(org, endpoint, method, input, previous.current.key);
    },
    onSuccess: ({ id }) => complete(id),
  });
}
