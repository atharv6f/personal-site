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

// One reason to pick a project, shown as a titled bullet on its Overview, with the page
// that backs its numbers when it has some.
export interface Point {
  title: string;
  text: string;
  source?: string;
}

// A write-up of the Hugging Face Harness Leaderboard's November results, the source for
// several of Halter's numbers.
const leaderboardReport = "https://pasqualepillitteri.it/en/news/30849/harness-leaderboard-coding-agent-harness-ranking";

export interface Project {
  slug: string;
  // Also the tag a post carries to show under this project.
  name: string;
  line: string; // no trailing period
  about: string[];
  points?: Point[];
  closing?: string; // a paragraph after the points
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
      "Halter is an open-source agent harness written in Rust. It is built to work as well with open-weight models as with frontier models.",
      "Halter aims to be the harness where a model you run yourself does its best work.",
    ],
    points: [
      {
        title: "Tuned for open models.",
        text: "Each open-weight model will get a setup that has been tested with it. On the same open model, switching harness changes 29 of every 100 task results.",
        source: leaderboardReport,
      },
      {
        title: "Fast on your machine.",
        text: "It will start quickly on a local model. Claude Code sends a local model about 25,000 tokens before the task, and one test waited 336.6 seconds for the first word.",
        source: "https://dev.to/mfolsom/the-ghost-in-the-cli-why-claude-code-kills-local-inference-dfc",
      },
      {
        title: "Same result twice.",
        text: "It will publish how often a task ends the same way when it runs again. The top harnesses solve only a third of tasks on all three tries.",
        source: leaderboardReport,
      },
      {
        title: "Cost you can see.",
        text: "It will show what each step costs as it runs. On the same models, a solved task costs anywhere from $0.29 to $3.35 depending on the harness.",
        source: leaderboardReport,
      },
      {
        title: "Sandboxed commands.",
        text: "Commands will run in a sandbox, so a bad command can't harm the rest of your machine.",
      },
      {
        title: "Private by default.",
        text: "The model will never see your keys, and nothing will leave your machine except the calls to the model you chose.",
      },
    ],
    closing:
      "It will be compared with OpenCode, Cline, OpenHands and Pi on Terminal-Bench, the Hugging Face Harness Leaderboard, Gaia2 and IBM's Open Agent Leaderboard.",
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
