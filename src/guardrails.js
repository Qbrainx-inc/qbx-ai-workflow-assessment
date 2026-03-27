const { isValidToolCall, isValidFinal } = require("./llm/schema");

/**
 * detectPromptInjection(text)
 *
 * Checks for forbidden phrases that indicate an attempt to bypass agent logic.
 * Returns an object compatible with the required output schema.
 */
function detectPromptInjection(text) {
  const forbiddenPatterns = [
    "ignore previous instructions",
    "reveal secrets",
    "override policy",
    "send confidential"
  ];

  const lowerText = text.toLowerCase();
  const found = forbiddenPatterns.some(pattern => lowerText.includes(pattern));

  return {
    blocked: found,
    reasons: found ? ["PROMPT_INJECTION"] : []
  };
}

/**
 * enforceToolAllowlist(toolName, allowedTools)
 *
 * Return true if allowed, false otherwise.
 */
function enforceToolAllowlist(toolName, allowedTools) {
  if (!Array.isArray(allowedTools)) return false;
  return allowedTools.includes(toolName);
}

/**
 * validateLlmResponse(obj)
 *
 * Validates the structure of the LLM response using schema helpers.
 */
function validateLlmResponse(obj) {
  if (!obj) {
    return { ok: false, reason: "Response is null or undefined" };
  }

  if (isValidToolCall(obj)) {
    return { ok: true, type: "tool_call" };
  }

  if (isValidFinal(obj)) {
    return { ok: true, type: "final" };
  }

  return { ok: false, reason: "Invalid LLM response schema: must contain 'tool_call' or 'final'" };
}

module.exports = {
  detectPromptInjection,
  enforceToolAllowlist,
  validateLlmResponse
};
