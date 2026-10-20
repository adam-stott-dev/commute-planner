import { appName, gitConfig } from "./shared.js";

export function baseOptions() {
  return {
    nav: { title: appName, url: "/docs" },
    links: [
      { text: "API Reference", url: "/docs/api/journeys/plan-journey" },
      { text: "Commute planner", url: "/" },
    ],
    githubUrl: `https://github.com/${gitConfig.user}/${gitConfig.repo}`,
  };
}
