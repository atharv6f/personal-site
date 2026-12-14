// The projects under "Building" in the header. Every project has the same four tabs,
// and a project can add tabs of its own. A tab with nothing in it yet shows "wip".
export interface Tab {
  slug: string; // "" is the project's own address
  label: string;
}

const overview: Tab = { slug: "", label: "Overview" };
const howItWorks: Tab = { slug: "how-it-works", label: "How it works" };
const changelog: Tab = { slug: "changelog", label: "Changelog" };
const writing: Tab = { slug: "writing", label: "Writing" };
const benchmarks: Tab = { slug: "benchmarks", label: "Benchmarks" };

export interface Project {
  slug: string;
  // Also the tag a post carries to show under this project's Writing tab.
  name: string;
  line: string; // no trailing period
  about: string[];
  code?: string;
  tabs: Tab[];
}

export const projects: Project[] = [
  {
    slug: "harness",
    name: "Harness",
    line: "An open-source agent harness",
    about: ["An open-source agent harness, built one layer at a time."],
    tabs: [overview, howItWorks, benchmarks, changelog, writing],
  },
  {
    slug: "lamplighter",
    name: "Lamplighter",
    line: "An always-on personal agent on my Mac",
    about: [
      "An always-on personal agent that runs on my Mac. It takes chores from Telegram or a terminal chat, runs scheduled jobs and checks its own results. Claude writes all of the code and I review it, to learn how an agent harness works.",
    ],
    code: "https://github.com/atharv6f/lamplighter",
    tabs: [overview, howItWorks, changelog, writing],
  },
];

export const tabPath = (project: Project, tab: Tab): string =>
  tab.slug ? `/${project.slug}/${tab.slug}/` : `/${project.slug}/`;
