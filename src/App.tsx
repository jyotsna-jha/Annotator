import { useState } from "react";
import { Editor } from "./components/Editor";
import { Home } from "./components/Home";

export function App() {
  const [projectId, setProjectId] = useState<string | null>(null);
  return projectId ? (
    <Editor key={projectId} projectId={projectId} onClose={() => setProjectId(null)} />
  ) : (
    <Home onOpen={setProjectId} />
  );
}
