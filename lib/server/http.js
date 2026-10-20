// The TomTom key for live drive times and address search (server only).
export const tomtomKey = () => {
  const k = process.env.TOMTOM_API_KEY;
  if (!k) throw new Error("TOMTOM_API_KEY is not set");
  return k;
};
