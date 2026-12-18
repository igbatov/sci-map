const palette = [
  { backgroundColor: "#FFFFFF", color: undefined },
  { backgroundColor: "#FFFFFF", color: undefined },
  { backgroundColor: "#FFFFFF", color: "undefined" },
  { backgroundColor: "#FFFFFF", color: "undefined" },
  { backgroundColor: "#E5E9D3", color: "undefined" },
  { backgroundColor: "#E5E9D3", color: "undefined" }
];

// Overall ratings are averages. Use the nearest step for both views.
export function ratingColors(overall = 0) {
  return palette[Math.round(overall)] ?? palette[0];
}

export function ratingLabelWeight(overall = 0) {
  const rating = Math.round(overall);
  return rating === 4 || rating === 5 ? "bold" : "normal";
}
