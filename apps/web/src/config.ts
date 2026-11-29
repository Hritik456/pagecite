/** Build-time constants. VITE_REPO_URL overrides the repo link (the Docker build context has no .git). */
export const REPO_URL: string = import.meta.env.VITE_REPO_URL || "https://github.com/Hritik456/pagecite";
export const docUrl = (path: string) => `${REPO_URL}/blob/main/${path}`;
