import type { SurveySummary } from "@/contract/schemas";

export const paths = {
  home: "/",
  newHome: "/new",
  capture: (id: string) => `/surveys/${id}/capture`,
  processing: (id: string) => `/surveys/${id}/processing`,
  review: (id: string) => `/surveys/${id}/review`,
  done: (id: string) => `/surveys/${id}/done`,
  plannerList: "/planner",
  planner: (id: string) => `/planner/${id}`,
  accuracy: (id: string) => `/accuracy/${id}`,
};

export function nextStepFor(s: Pick<SurveySummary, "id" | "status">) {
  switch (s.status) {
    case "capturing":
      return paths.capture(s.id);
    case "processing":
      return paths.processing(s.id);
    case "review":
      return paths.review(s.id);
    default:
      return paths.planner(s.id);
  }
}
