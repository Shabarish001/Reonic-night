"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/contract/api";
import type { ResolveFlagBody, Survey, UpdateFieldBody } from "@/contract/schemas";

export const qk = {
  surveys: ["surveys"] as const,
  survey: (id: string) => ["survey", id] as const,
  status: (id: string) => ["status", id] as const,
  accuracy: (id: string) => ["accuracy", id] as const,
};

export const useTemplate = () => useQuery({ queryKey: ["template"] as const, queryFn: api.getTemplate, staleTime: 60_000 });

export const useSurveys = () => useQuery({ queryKey: qk.surveys, queryFn: api.listSurveys });

export const useSurvey = (id: string) => useQuery({ queryKey: qk.survey(id), queryFn: () => api.getSurvey(id), enabled: !!id });

export const useProcessingStatus = (id: string, enabled: boolean) =>
  useQuery({
    queryKey: qk.status(id),
    queryFn: () => api.getStatus(id),
    enabled,
    refetchInterval: (q) => (q.state.data?.stage === "done" || q.state.data?.stage === "failed" ? false : 700),
  });

export const useAccuracy = (id: string) =>
  useQuery({ queryKey: qk.accuracy(id), queryFn: () => api.getAccuracy(id), retry: false });

function useSurveyMutation<V>(id: string, fn: (v: V) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (data) => {
      if (data && typeof data === "object" && "template" in data) qc.setQueryData(qk.survey(id), data as Survey);
      qc.invalidateQueries({ queryKey: qk.survey(id) });
      qc.invalidateQueries({ queryKey: qk.surveys, refetchType: "all" }); // refresh the home list now, not on its next mount
    },
  });
}

export const useUploadPhoto = (id: string) =>
  useSurveyMutation(id, ({ file, section }: { file: File; section: string | null }) => api.uploadPhoto(id, file, section));

export const useSaveMemo = (id: string) =>
  useSurveyMutation(id, (input: Parameters<typeof api.saveMemo>[1]) => api.saveMemo(id, input));

export const useUpdateField = (id: string) =>
  useSurveyMutation(id, ({ key, body }: { key: string; body: UpdateFieldBody }) => api.updateField(id, key, body));

export const useResolveFlag = (id: string) =>
  useSurveyMutation(id, ({ flagId, body }: { flagId: string; body: ResolveFlagBody }) =>
    api.resolveFlag(id, encodeURIComponent(flagId), body),
  );

export const useSubmit = (id: string) => useSurveyMutation(id, () => api.submit(id));

export const useUpdatePhoto = (id: string) =>
  useSurveyMutation(id, ({ photoId, section }: { photoId: string; section: string | null }) =>
    api.updatePhoto(id, photoId, { section }),
  );

export const useDeletePhoto = (id: string) => useSurveyMutation(id, (photoId: string) => api.deletePhoto(id, photoId));

/** Speech-to-text for a recording. Not cached: the result goes into the editable notes. */
export const useTranscribe = (id: string) => useMutation({ mutationFn: (audio: Blob) => api.transcribe(id, audio) });
