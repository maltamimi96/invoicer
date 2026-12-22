export function project({ asOf, jobs }) {
  if (
    new Date(asOf).toISOString() !== asOf ||
    !Array.isArray(jobs) ||
    !jobs.length
  )
    throw Error("Missing snapshot");
  const seen = new Set();
  return {
    asOf,
    jobs: jobs.map(({ number, status, scheduled_date }) => {
      if (
        typeof number !== "string" ||
        !/^WO-\d+$/.test(number) ||
        seen.has(number) ||
        ![
          "assigned",
          "in_progress",
          "completed",
          "draft",
          "submitted",
          "reviewed",
          "cancelled",
        ].includes(status) ||
        (scheduled_date !== null &&
          (typeof scheduled_date !== "string" ||
            !/^\d{4}-\d\d-\d\d$/.test(scheduled_date) ||
            new Date(scheduled_date).toISOString().slice(0, 10) !==
              scheduled_date))
      )
        throw Error("Invalid work order");
      seen.add(number);
      return { number, status, scheduled_date };
    }),
  };
}
