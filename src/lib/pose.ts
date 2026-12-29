/** The 17 COCO body keypoints, in COCO order. */
export const KEYPOINT_NAMES = [
  "Nose", "Left Eye", "Right Eye", "Left Ear", "Right Ear", "Left Shoulder", "Right Shoulder", "Left Elbow",
  "Right Elbow", "Left Wrist", "Right Wrist", "Left Hip", "Right Hip", "Left Knee", "Right Knee", "Left Ankle",
  "Right Ankle",
];

export const KEYPOINT_COLORS = [
  "#e8458f", "#9b6cf0", "#4aa3e8", "#5bb86a", "#3f9f57", "#3d7bf2", "#2f63e0", "#f59a4a", "#ef8433",
  "#ef4466", "#e3304f", "#20b07c", "#169d6d", "#8e5cf0", "#9b45dc", "#f2b237", "#3a6ff0",
];

/** Which joints are connected: arms, torso, legs, face. */
export const SKELETON: [number, number][] = [
  [5, 7], [7, 9], [6, 8], [8, 10], [5, 6], [5, 11], [6, 12], [11, 12],
  [11, 13], [13, 15], [12, 14], [14, 16], [0, 1], [0, 2], [1, 3], [2, 4],
];

/** Each keypoint's partner when an image is mirrored (used by YOLO pose training). */
export const FLIP_INDEX = [0, 2, 1, 4, 3, 6, 5, 8, 7, 10, 9, 12, 11, 14, 13, 16, 15];
