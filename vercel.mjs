import { r2Origin } from "./scripts/r2-snapshot.mjs";

const origin = r2Origin(process.env.FOOTPATH_R2_ORIGIN);
export const config = {
  framework: "vite",
  installCommand: "pnpm install --frozen-lockfile",
  outputDirectory: "dist",
  redirects: origin
    ? [
        {
          source: "/data/:digest([a-f0-9]{64}).bin",
          destination: `${origin}/data/:digest.bin`,
          permanent: false,
        },
      ]
    : [],
  headers: [
    {
      source: "/data/version.json",
      headers: [
        { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
      ],
    },
    {
      source: "/data/(.*).bin",
      headers: [
        { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
      ],
    },
  ],
};
