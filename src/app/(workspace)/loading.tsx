import { Icon } from "@/components/workspace/icon";

export default function WorkspaceLoading() {
  return (
    <div
      role="status"
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: "10px",
        minHeight: "55vh",
        color: "#64707b",
        fontSize: "15px",
      }}
    >
      <Icon name="folder" style={{ width: "20px", height: "20px", color: "#da152b" }} />
      <span>Loading view…</span>
    </div>
  );
}
