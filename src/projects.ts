// The projects under "Building" in the header. Every project has an Overview, How it works
// and Changelog tab, and can add tabs of its own. A tab with nothing in it yet shows "wip".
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
  // Also the tag a post carries to show under this project.
  name: string;
  line: string; // no trailing period
  about: string[];
  code?: string;
  tabs: Tab[];
  // The tab that lists the project's posts. A post links back to it.
  postsTab: Tab;
}

export const projects: Project[] = [
  {
    slug: "halter",
    name: "Halter",
    line: "An open-source agent harness",
    about: [
      "Halter is an open-source agent harness: the program that sits between a language model and a terminal. It gives the model a task, runs the shell commands and file edits the model asks for, and decides when to stop.",
      "The core is written in Rust and ships as one program, halter. It works with Anthropic's API and with any OpenAI-compatible endpoint, including open-weight models. Each turn reports its tokens and cost. Commands run in the workspace with the user's own permissions.",
      "Every step goes into a session record. A session cut off by a crash or a kill carries on from that record, and no command runs twice.",
      "A change that claims to make Halter better is measured against the version before it, and the result is kept whether it passed or failed. On a run of ten Terminal-Bench tasks with DeepSeek V4.1 Flash, Halter solved 2 for $0.93. Ten tasks are too few to rank it against other harnesses.",
    ],
    code: "https://github.com/halter-harness/halter",
    // Halter's posts explain how each part works, so they sit under that tab.
    tabs: [overview, howItWorks, benchmarks, changelog],
    postsTab: howItWorks,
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
    postsTab: writing,
  },
];

// The project a post belongs to: the first project whose name is one of the post's tags.
export const projectOfTags = (tags: string[]): Project | undefined =>
  projects.find((p) => tags.includes(p.name));

export const tabPath = (project: Project, tab: Tab): string =>
  tab.slug ? `/${project.slug}/${tab.slug}/` : `/${project.slug}/`;
