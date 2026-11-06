import cytoscape from "cytoscape";

export function graphElements(project, net) {
  return [
    ...net.personaIds.map((id) => {
      const p = project.personas.find((p) => p.id === id);
      return {
        data: { id: "p-" + id, key: id, label: p.name, color: p.color },
        position: { x: net.nodes[id][0] * 8, y: net.nodes[id][1] * 5 },
      };
    }),
    ...net.relations.map((r) => ({
      data: {
        id: "r-" + r.id,
        key: r.id,
        source: "p-" + r.from,
        target: "p-" + r.to,
        label: r.label,
      },
    })),
  ];
}
export const graphStyle = [
  {
    selector: "node",
    style: {
      shape: "round-rectangle",
      width: 132,
      height: 52,
      "background-color": "#ffffff",
      "border-width": 2,
      "border-color": "data(color)",
      label: "data(label)",
      color: "#34323f",
      "font-family": "system-ui",
      "font-size": 14,
      "font-weight": 500,
      "text-valign": "center",
      "text-halign": "center",
      "text-wrap": "ellipsis",
      "text-max-width": 112,
      "overlay-opacity": 0,
    },
  },
  {
    selector: "edge",
    style: {
      width: 1.7,
      "line-color": "#a9a6b8",
      "curve-style": "bezier",
      label: "data(label)",
      "font-family": "system-ui",
      "font-size": 11,
      color: "#625a72",
      "text-background-color": "#faf9fd",
      "text-background-opacity": 1,
      "text-background-padding": "5px",
      "text-background-shape": "roundrectangle",
      "text-rotation": "none",
      "text-wrap": "ellipsis",
      "text-max-width": 130,
      "overlay-opacity": 0,
    },
  },
  {
    selector: ".chosen",
    style: {
      "border-color": "#6b58cb",
      "border-width": 3,
      "background-color": "#f3efff",
      "line-color": "#6b58cb",
      color: "#5543ae",
      width: 132,
    },
  },
  { selector: "edge.chosen", style: { width: 3 } },
  {
    selector: ".connecting",
    style: {
      "border-color": "#6b58cb",
      "border-width": 4,
      "background-color": "#ede7ff",
    },
  },
];
export function graphPosition(position) {
  return [
    Math.max(-10000, Math.min(10000, position.x / 8)),
    Math.max(-10000, Math.min(10000, position.y / 5)),
  ];
}
export function arrangeGraph(project, net) {
  if (!net.personaIds.length) return {};
  const layout = cytoscape({
    headless: true,
    styleEnabled: true,
    elements: graphElements(project, net),
    style: graphStyle,
  });
  try {
    layout
      .layout({
        name: "cose",
        animate: false,
        fit: false,
        randomize: false,
        nodeDimensionsIncludeLabels: true,
        componentSpacing: 70,
        nodeRepulsion: () => 10000,
        idealEdgeLength: () => 60,
        numIter: 700,
      })
      .run();
    // Favor the wide editor pane when the force layout forms a tall cluster.
    // Rotate centers only when doing so keeps the rectangular name cards apart.
    const initialBox = layout.nodes().boundingBox();
    const rotated = layout
      .nodes()
      .map((node) => ({ x: node.position("y"), y: node.position("x") }));
    const hasOverlap = rotated.some((a, i) =>
      rotated
        .slice(i + 1)
        .some((b) => Math.abs(a.x - b.x) < 152 && Math.abs(a.y - b.y) < 72),
    );
    if (initialBox.h > initialBox.w && !hasOverlap)
      layout.nodes().forEach((node, i) => node.position(rotated[i]));
    const box = layout.nodes().boundingBox();
    return Object.fromEntries(
      layout.nodes().map((node) => [
        node.data("key"),
        graphPosition({
          x: node.position("x") - box.x1 - box.w / 2 + 400,
          y: node.position("y") - box.y1 - box.h / 2 + 250,
        }),
      ]),
    );
  } finally {
    layout.destroy();
  }
}

export function mountGraph(
  container,
  project,
  net,
  {
    onMove,
    onCharacter,
    onRelation,
    onSelect,
    onEditSelection,
    onDeleteSelection,
    viewports = new Map(),
    projectKey = "",
  },
) {
  let currentNet = net.id,
    connecting = null,
    selection = null;
  const cacheKey = () => `${projectKey}:${currentNet}`;
  const cy = cytoscape({
    container,
    layout: { name: "preset" },
    minZoom: 0.12,
    maxZoom: 2.5,
    boxSelectionEnabled: false,
    autounselectify: true,
    elements: graphElements(project, net),
    style: graphStyle,
  });
  const remember = () =>
    viewports.set(cacheKey(), { zoom: cy.zoom(), pan: { ...cy.pan() } });
  const fit = () => {
    if (!cy.nodes().length) return;
    cy.fit(undefined, 30);
    if (cy.zoom() > 1.15) {
      cy.zoom(1.15);
      cy.center();
    }
  };
  const restore = () => {
    const saved = viewports.get(cacheKey());
    if (saved) {
      cy.zoom(saved.zoom);
      cy.pan(saved.pan);
    } else fit();
  };
  restore();
  cy.on("tap", "node", (e) => {
    container.focus({ preventScroll: true });
    if (connecting !== null) onCharacter(e.target.data("key"));
    else onSelect({ type: "node", id: e.target.data("key") });
  });
  cy.on("tap", "edge", (e) => {
    if (connecting === null) {
      container.focus({ preventScroll: true });
      onSelect({ type: "edge", id: e.target.data("key") });
    }
  });
  cy.on("dbltap", "node", (e) => {
    if (connecting === null) onCharacter(e.target.data("key"));
  });
  cy.on("dbltap", "edge", (e) => {
    if (connecting === null) onRelation(e.target.data("key"));
  });
  cy.on("tap", (e) => {
    if (e.target === cy && connecting === null) onSelect(null);
  });
  cy.on("dragfree", "node", (e) =>
    onMove(e.target.data("key"), graphPosition(e.target.position())),
  );
  const keys = (e) => {
    if (!selection || connecting !== null) return;
    if (e.key === "Enter") {
      e.preventDefault();
      onEditSelection();
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      onDeleteSelection();
    } else if (
      selection.type === "node" &&
      ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)
    ) {
      e.preventDefault();
      e.stopPropagation();
      const pos = { ...cy.getElementById("p-" + selection.id).position() },
        step = e.shiftKey ? 20 : 5;
      pos.x +=
        e.key === "ArrowRight" ? step : e.key === "ArrowLeft" ? -step : 0;
      pos.y += e.key === "ArrowDown" ? step : e.key === "ArrowUp" ? -step : 0;
      onMove(selection.id, graphPosition(pos));
    }
  };
  container.addEventListener("keydown", keys);
  return {
    fit,
    viewport: () => ({ zoom: cy.zoom(), pan: cy.pan() }),
    resize: () => cy.resize(),
    arrange: () => arrangeGraph(project, net),
    update(nextProject, nextNet, connectFrom, selected, tool) {
      const changed = nextNet.id !== currentNet;
      if (changed) {
        remember();
        currentNet = nextNet.id;
      }
      project = nextProject;
      net = nextNet;
      selection = selected;
      connecting = tool === "connect" ? connectFrom || "" : null;
      const elements = graphElements(project, net),
        ids = new Set(elements.map((e) => e.data.id));
      cy.batch(() => {
        cy.elements()
          .filter((e) => !ids.has(e.id()))
          .remove();
        for (const value of elements) {
          const element = cy.getElementById(value.data.id);
          if (element.length) {
            if (
              value.data.source &&
              (element.data("source") !== value.data.source ||
                element.data("target") !== value.data.target)
            )
              element.move({
                source: value.data.source,
                target: value.data.target,
              });
            element.data(value.data);
            if (value.position) element.position(value.position);
          } else cy.add(value);
        }
        cy.elements().removeClass("connecting chosen");
        if (connectFrom)
          cy.getElementById("p-" + connectFrom).addClass("connecting");
        if (selected)
          cy.getElementById(
            (selected.type === "node" ? "p-" : "r-") + selected.id,
          ).addClass("chosen");
      });
      if (tool === "connect") cy.nodes().ungrabify();
      else cy.nodes().grabify();
      if (changed) restore();
    },
    destroy() {
      remember();
      container.removeEventListener("keydown", keys);
      cy.destroy();
    },
  };
}
