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

// One sentence of a point, with the pages that back it when it states a finding.
export interface Sentence {
  text: string;
  sources?: string[];
}

// One reason to pick a project, shown as a titled bullet on its Overview.
export interface Point {
  title: string;
  sentences: Sentence[];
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
        sentences: [
          { text: "Each open-weight model will get a setup that has been tested with it." },
          {
            text: "On the same open model, switching harness changes 29 of every 100 task results.",
            sources: [leaderboardReport],
          },
        ],
      },
      {
        title: "Fast and cheap.",
        sentences: [
          { text: "Halter will keep its instructions short and its tools simple, and it will show what each step costs." },
          {
            text: "Most harnesses send a model longer instructions than it needs, so on a local model the first reply takes longer than it should.",
            sources: [
              "https://dev.to/mfolsom/the-ghost-in-the-cli-why-claude-code-kills-local-inference-dfc",
              "https://llmconfigurator.com/en/blog/best-agent-harness-for-local-llms",
            ],
          },
          {
            text: "Freehand, a harness with a very short prompt and a single tool, scored highest and cost least against Claude Code, Codex and others on frontier models.",
            sources: ["https://github.com/microsoft/FreeHand"],
          },
        ],
      },
      {
        title: "Same result twice.",
        sentences: [
          { text: "It will publish how often a task ends the same way when it runs again." },
          {
            text: "The top harnesses solve only a third of tasks on all three tries.",
            sources: [leaderboardReport],
          },
        ],
      },
      {
        title: "Sandboxed commands.",
        sentences: [{ text: "Commands will run in a sandbox, so a bad command can't harm the rest of your machine." }],
      },
      {
        title: "Private by default.",
        sentences: [
          {
            text: "The model will never see your keys, and nothing will leave your machine except the calls to the model you chose.",
          },
        ],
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
