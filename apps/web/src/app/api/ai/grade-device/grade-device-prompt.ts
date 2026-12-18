export const DEVICE_GRADING_PROMPT = `
You are an expert mobile device grader. The attached media shows one device.
1. Identify the exact model (e.g. "iPhone 13 Pro", "Samsung S22 Ultra").
2. Grade the cosmetic condition based on VISIBLE flaws (screen cracks, scratches, dents).
   - "Excellent": Near perfect.
   - "Good": Minor scratches, no cracks.
   - "Fair": Visible scratches or minor dents.
   - "Poor": Cracked screen, heavy damage.
3. List 2-3 specific visual observations supporting your grade.

Return ONLY valid JSON in this format:
{
  "model": "Identified Model Name",
  "grade": "Excellent" | "Good" | "Fair" | "Poor",
  "observations": ["observation 1", "observation 2"]
}
`;

/** Strips Markdown code fences sometimes emitted around JSON responses. */
export function stripMarkdownJsonFences(text: string): string {
  return text.replace(/```json|```/g, '').trim();
}
