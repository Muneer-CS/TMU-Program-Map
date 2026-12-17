import { readFile, writeFile } from "node:fs/promises";

const assetPath = "data/map-bootstrap.json";

export function createMapBootstrap(atlas, catalogue) {
  const program = atlas.programs.find(({ id }) => id === "computer-science");
  if (!program?.structured_requirements) throw new Error("Default Computer Science requirements are missing.");

  const codes = new Set();
  const tables = new Set();
  for (const node of program.structured_requirements.definitions) {
    function visit(requirement) {
      if (requirement.course_code) codes.add(requirement.course_code);
      if (requirement.table_url) tables.add(requirement.table_url);
      (requirement.children ?? []).forEach(visit);
    }
    visit(node);
  }

  return {
    atlas: {
      programs: [program],
      program_names: atlas.programs.map(({ name }) => name),
      minors: [],
      compatibility: [],
      program_tables: atlas.program_tables.filter(({ source }) => tables.has(source)),
      shared_requirements: atlas.shared_requirements,
      unresolved_references: atlas.unresolved_references,
    },
    // Keep all course identities and selection inputs. The default map's courses
    // also retain their descriptions while the full catalogue loads separately.
    courses: catalogue.courses.map((course) => {
      const {
        code, name, source, sections, prerequisites, corequisites, antirequisites,
        restrictions, requisite_text, custom_requisites, open_elective_status, topic_tags_inferred,
      } = course;
      return {
        code, name, source, sections, prerequisites, corequisites, antirequisites,
        restrictions, requisite_text, custom_requisites, open_elective_status, topic_tags_inferred,
        description: codes.has(code) ? course.description : "",
      };
    }),
  };
}

export function mapBootstrapPlugin() {
  const readBootstrap = async () => {
    const [atlas, catalogue] = await Promise.all([
      readFile("public/data/course-atlas.json", "utf8"),
      readFile("public/data/electives.json", "utf8"),
    ]);
    return JSON.stringify(createMapBootstrap(JSON.parse(atlas), JSON.parse(catalogue)));
  };

  return {
    name: "program-map-bootstrap",
    configureServer(server) {
      server.middlewares.use(`/${assetPath}`, async (_request, response, next) => {
        try {
          response.setHeader("Content-Type", "application/json");
          response.end(await readBootstrap());
        } catch (error) {
          next(error);
        }
      });
    },
    async writeBundle(output) {
      if (output.dir === "pages-dist" || output.dir?.endsWith("/pages-dist") || output.dir?.endsWith("\\pages-dist")) {
        await writeFile(`${output.dir}/${assetPath}`, await readBootstrap());
      }
    },
  };
}
