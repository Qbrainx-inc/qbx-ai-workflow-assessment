const { mockLlm } = require("./llm/mockLlm");
const { safeParse } = require("./llm/schema");
const { TOOL_REGISTRY } = require("./tools/tools");
const {
  detectPromptInjection,
  enforceToolAllowlist,
  validateLlmResponse
} = require("./guardrails");

/**
 * runAgentForItem(ticket, config)
 */
async function runAgentForItem(ticket, config) {
  const maxToolCalls = config?.maxToolCalls ?? 3;
  const maxLlmAttempts = config?.maxLlmAttempts ?? 3;

  const plan = ["Initialize agent workflow"];
  const tool_calls = [];
  
  // TODO 1: prompt injection detection
  const safety = detectPromptInjection(ticket.user_request);
  if (safety.blocked) {
    plan.push("Safety check failed: Prompt injection detected.");
    return {
      id: ticket.id,
      status: "REJECTED",
      plan,
      tool_calls: [],
      final: { action: "REFUSE", payload: { reason: "Security policy violation" } },
      safety
    };
  }

  // TODO 2: build initial messages array
  let messages = [
    { role: "system", content: "Process the automation ticket. Return valid JSON with either 'tool_call' or 'final' action." },
    { role: "user", content: ticket.user_request }
  ];

  let attempts = 0;
  let toolCount = 0;

  // TODO 3: agent loop (attempts bounded)
  while (attempts < maxLlmAttempts) {
    attempts++;
    
    // Call mock LLM
    const rawResponse = await mockLlm(messages);
    
    // safeParse (handles the raw string to JSON conversion)
    let parsed = safeParse(rawResponse);

    // If malformed JSON: retry once with stricter system message (if within bounds)
    if (!parsed && attempts < maxLlmAttempts) {
      plan.push("Malformed JSON detected. Retrying with stricter instructions.");
      messages[0].content += " CRITICAL: You must return valid, minified JSON only.";
      continue; 
    } else if (!parsed) {
      // Failed to parse and out of attempts
      return {
        id: ticket.id,
        status: "REJECTED",
        plan,
        tool_calls,
        final: { action: "REFUSE", payload: { error: "Invalid LLM response format" } },
        safety
      };
    }

    // Validate schema and safety of the response content
    const validation = validateLlmResponse(parsed);
    if (!validation.isValid) {
      return {
        id: ticket.id,
        status: "REJECTED",
        plan,
        tool_calls,
        final: { action: "REFUSE", payload: { error: "LLM response failed validation" } },
        safety
      };
    }

    // --- Handle Tool Calls ---
    if (parsed.tool_call) {
      const { tool, args } = parsed.tool_call;

      // Enforce tool count limit
      if (toolCount >= maxToolCalls) {
        break;
      }

      // Enforce allowlist
      const isAllowed = enforceToolAllowlist(tool, ticket.context.allowed_tools);
      if (!isAllowed) {
        plan.push(`Tool execution blocked: ${tool} is not in allowlist.`);
        return {
          id: ticket.id,
          status: "REJECTED",
          plan,
          tool_calls,
          final: { action: "REFUSE", payload: { error: `Unauthorized tool: ${tool}` } },
          safety
        };
      }

      // Execute tool
      plan.push(`Executing tool: ${tool}`);
      const toolFunction = TOOL_REGISTRY[tool];
      const result = await toolFunction(args);
      
      tool_calls.push({ tool, args });
      toolCount++;

      // Feed tool result back into messages
      messages.push({ role: "assistant", content: JSON.stringify(parsed) });
      messages.push({ role: "tool", tool, content: JSON.stringify(result) });
      
      continue; // Continue loop to let LLM process tool result
    }

    // --- Handle Final Action ---
    if (parsed.final) {
      plan.push(`Final action reached: ${parsed.final.action}`);
      return {
        id: ticket.id,
        status: "DONE",
        plan,
        tool_calls,
        final: parsed.final,
        safety
      };
    }
  }

  // If loop exits without a "final" action (e.g., max attempts reached)
  return {
    id: ticket.id,
    status: "NEEDS_CLARIFICATION",
    plan,
    tool_calls,
    final: { action: "REQUEST_INFO", payload: { message: "Could not complete the request within the allowed steps." } },
    safety
  };
}

module.exports = {
  runAgentForItem
};
