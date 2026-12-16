/** The 7 pages of the approved flow. */
export const paths = {
  visits: "/", // 1 · Site visits list
  newVisit: "/new", // 1b · New site visit form
  capture: (id: string) => `/surveys/${id}/capture`, // 2
  memo: (id: string) => `/surveys/${id}/memo`, // 3
  processing: (id: string) => `/surveys/${id}/processing`, // 4
  review: (id: string) => `/surveys/${id}/review`, // 5 (+ 6 as a sheet)
  done: (id: string) => `/surveys/${id}/done`, // 7
};
