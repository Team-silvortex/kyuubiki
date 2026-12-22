import { studyProviderCode, type StudyModelFailure } from "./study-model-evidence.ts";

type Field = "key" | "protocol" | "address" | "model";
const protocols = { chat: "Chat Completions", responses: "Responses", ollama: "Ollama" };

export function studyFailureText(issue: StudyModelFailure, language: string, review = false) {
  const { code, protocol, status } = issue;
  const detail = code === "http" ? studyProviderCode(status, issue.providerCode) : undefined;
  const t = (en: string, zh: string, ja: string, es: string) =>
    language.startsWith("zh") ? zh : language === "ja" ? ja : language === "es" ? es : en;
  const explain = (field: Field, title: string, action: string) => ({
    field, title, action,
    evidence: [protocols[protocol], status && "HTTP " + status, detail].filter(Boolean).join(" · "),
  });
  const verify = t("Check the provider’s usage before submitting again.", "再次提交前先查服务商的用量记录。",
    "再送信の前に利用履歴を確認してください。", "Comprueba el uso del servicio antes de volver a enviar.");
  const model = t("Check the model name, project access and JSON support.", "核对模型名称、项目权限和 JSON 输出支持。",
    "モデル名、プロジェクトの権限、JSON 対応を確認してください。", "Revisa el modelo, los permisos del proyecto y la compatibilidad con JSON.");
  const json = t("Use a model that returns a single JSON object without commentary.", "请选择能直接返回单个 JSON 对象的模型，不要附加说明。",
    "説明なしで JSON オブジェクトを 1 つ返すモデルを選択してください。", "Usa un modelo que devuelva un único objeto JSON sin comentarios.");
  const edit = t("Check the model and remove conflicting instructions from the note.", "核对模型，移除备注中与示例冲突的要求。",
    "モデルを確認し、例と矛盾する指示をメモから削除してください。", "Revisa el modelo y quita las indicaciones que contradigan el ejemplo.");

  if (review && ["proposal_size", "proposal_json", "proposal_shape", "decision"].includes(code)) {
    const title = code === "proposal_size"
      ? t("Review reply exceeded 256 characters.", "复查回复超过 256 个字符。",
        "再検討の回答が 256 文字を超えました。", "La respuesta de revisión superó los 256 caracteres.")
      : code === "decision"
        ? t("That review choice is not available.", "本轮没有这个复查选项。",
          "今回選べない項目です。", "Esa opción de revisión no está disponible.")
        : t("Invalid review reply. Expected one JSON field: probe.", "复查回复格式错误，JSON 只能包含 probe 字段。",
          "再検討の回答には JSON の probe だけが必要です。", "La revisión requiere un único campo JSON: probe.");
    return explain("model", title, t("Use a model that returns only probe with an offered choice or finish.",
      "请选择能仅通过 probe 返回本轮可选项或 finish 的模型。",
      "probe だけで今回の選択肢または finish を返せるモデルを使ってください。",
      "Usa un modelo que devuelva solo probe con una opción ofrecida o finish."));
  }

  switch (code) {
    case "credential":
      return explain("key", t("Saved key unavailable or changed. Nothing sent.", "已保存的密钥不可用或已更换，本次未发送。",
        "保存したキーが利用できないか変更されました。未送信です。", "La clave guardada no está disponible o cambió. No se envió nada."),
        t("Check the saved key for this endpoint, or enter a session key.", "重新检查此接口保存的密钥，或输入本次使用的密钥。",
          "保存したキーを確認するか今回のみのキーを入力してください。", "Comprueba la clave de este destino o utiliza una clave de sesión."));
    case "key_format":
      return explain("key", t("Key format invalid. Nothing sent.", "密钥格式有误，未发送请求。",
        "キーの書式が不正です。未送信です。", "Formato de clave incorrecto. No se envió nada."),
        t("Paste only the key without spaces or a Bearer prefix.", "只粘贴密钥，不要包含空格或 Bearer 前缀。",
          "空白や Bearer を付けずにキーを入力してください。", "Pega solo la clave, sin espacios ni el prefijo Bearer."));
    case "transport":
      return explain("address", t("No readable HTTP response. Delivery unknown.", "未收到可读取的 HTTP 响应，无法确认是否送达。",
        "HTTP 応答を読み取れません。到達は未確認です。", "Sin respuesta HTTP legible. Entrega no confirmada."),
        t("Check the address, network, TLS and cross-origin policy.", "请检查地址、网络、证书和跨域设置。",
          "アドレス、ネットワーク、TLS、CORS を確認してください。", "Revisa la dirección, la red, TLS y CORS.") + " " + verify);
    case "timeout":
      return explain("address", status
        ? t("Timed out reading the reply.", "读取响应超时。", "応答の読み取りがタイムアウトしました。", "Tiempo agotado al leer la respuesta.")
        : t("Model request timed out. Delivery unknown.", "等待模型超时，无法确认是否送达。",
          "タイムアウトしました。到達は未確認です。", "Tiempo de espera agotado. Entrega no confirmada."), verify);
    case "http":
      if (detail === "model_not_found") return explain("model",
        t("Model not found or unavailable to this project.", "模型不存在或当前项目不可用。",
          "モデルが見つからないか、このプロジェクトでは利用できません。", "Modelo no encontrado o no disponible en este proyecto."),
        t("Check the exact model ID and the project's allowed models.", "核对模型 ID 和该项目的可用模型列表。",
          "モデル ID とプロジェクトで許可されたモデルを確認してください。", "Revisa el ID exacto y los modelos permitidos en el proyecto."));
      if (detail === "route_not_found" || detail === "endpoint_not_found") return explain("address",
        t("API route not found.", "接口路径不存在。", "API パスが見つかりません。", "Ruta de API no encontrada."),
        t("Check the base URL and selected protocol.", "核对基础地址和所选协议。",
          "ベース URL とプロトコルを確認してください。", "Revisa la URL base y el protocolo."));
      if (detail === "insufficient_quota") return explain("model",
        t("Insufficient quota.", "可用额度不足。", "利用枠が不足しています。", "Cuota insuficiente."),
        t("Check this project's available quota before retrying.", "重试前先核对当前项目的剩余额度。",
          "再試行前にプロジェクトの残りの利用枠を確認してください。", "Comprueba la cuota disponible del proyecto antes de reintentar."));
      if (detail === "rate_limit_exceeded") return explain("model",
        t("Rate limit reached.", "已触发限流。", "レート制限に達しました。", "Se alcanzó el límite de frecuencia."),
        t("Check the project's rate limits and wait before retrying.", "核对项目的速率限制，稍后再试。",
          "プロジェクトのレート制限を確認し、時間をおいて再試行してください。", "Revisa los límites de frecuencia y espera antes de reintentar."));
      if (status === 401) return explain("key", t("Access denied.", "身份验证失败。", "認証に失敗しました。", "Acceso denegado."),
        t("Check that the key belongs to this project and has not expired.", "检查密钥所属项目、有效期，必要时重新填写。",
          "キーのプロジェクトと有効期限を確認してください。", "Comprueba el proyecto y la fecha de caducidad de la clave."));
      if (status === 403 && protocol === "ollama") return explain("address",
        t("Ollama denied access.", "Ollama 拒绝访问。", "Ollama がアクセスを拒否しました。", "Ollama denegó el acceso."),
        t("Check the service URL, its allowed origins for Hub and any gateway permissions.",
          "请核对服务地址、Hub 来源是否获准，以及网关权限。",
          "サービスの URL、Hub のオリジン許可とゲートウェイ権限を確認してください。",
          "Revisa la URL del servicio, los orígenes permitidos de Hub y los permisos de la pasarela."));
      if (status === 403) return explain("protocol",
        t("API access denied.", "API 拒绝访问。", "API へのアクセスが拒否されました。", "Acceso a la API denegado."),
        protocol === "responses"
          ? t("Check endpoint and model permissions. For a Chat Completions-only key, select Chat Completions.",
            "检查接口和模型权限。密钥若只允许 Chat Completions，请改选该协议。",
            "権限を確認してください。Chat Completions 専用のキーなら、その API を選択してください。",
            "Revisa los permisos. Si la clave solo admite Chat Completions, elige ese protocolo.")
          : t("Check that the project key can call this API and model.", "核对项目密钥是否允许调用该接口和模型。",
            "キーがこの API とモデルを使用できるか確認してください。", "Comprueba los permisos de la clave para esta API y el modelo."));
      if (status === 429) return explain("model",
        t("Rate or quota limit reached.", "触发限流或额度不足。", "リクエスト上限または利用枠に達しました。", "Límite de uso o frecuencia alcanzado."),
        t("Check project usage and rate limits before retrying.", "先检查该项目的额度和请求频率限制。",
          "再試行前に利用枠とレート制限を確認してください。", "Revisa la cuota y los límites de frecuencia antes de reintentar."));
      if (status === 404 || status === 405) return explain("address",
        t("API route or model unavailable.", "接口路径或模型不可用。", "API パスまたはモデルを利用できません。", "Ruta de API o modelo no disponible."),
        t("Check the base URL, API protocol and model name.", "检查基础地址、API 协议和模型名称。",
          "ベース URL、API、モデル名を確認してください。", "Revisa la URL base, el protocolo y el nombre del modelo."));
      if (status && (status >= 500 || status === 408)) return explain("address",
        t("Service or gateway error.", "服务或网关异常。", "サービスまたはゲートウェイのエラーです。", "Error del servicio o la pasarela."), verify);
      return explain("model", t("API rejected the request.", "API 拒绝了请求。", "API が要求を拒否しました。", "La API rechazó la solicitud."), model);
    case "api_error":
      return explain("model", t("The API returned an error instead of a reply.", "接口返回了错误，未提供模型回复。",
        "API が応答の代わりにエラーを返しました。", "La API devolvió un error en vez de una respuesta."), model);
    case "envelope":
      return explain("protocol", t("Unexpected API response format.", "响应格式与所选 API 协议不符。",
        "API 応答の形式が異なります。", "Formato inesperado de respuesta de la API."),
        t("Match the API protocol to the endpoint. A single, non-streaming reply is required.", "核对协议与地址。服务需返回单条非流式回复。",
          "API と URL を確認し、非ストリーミングの応答を 1 つ返してください。", "Revisa el protocolo y la URL. Se necesita una sola respuesta sin transmisión."));
    case "interrupted":
      return explain("address", t("Response interrupted after headers.", "收到响应头后连接中断。",
        "ヘッダー受信後に応答が途切れました。", "Respuesta interrumpida tras las cabeceras."), verify);
    case "response_size":
      return explain("model", t("API response exceeded 1 MiB.", "接口响应超过 1 MiB。",
        "API 応答が 1 MiB を超えました。", "La respuesta de la API superó 1 MiB."), json);
    case "empty":
      return explain("protocol", t("The reply contained no model text.", "已收到响应，但没有模型正文。",
        "応答にモデルの本文がありません。", "La respuesta no contiene texto del modelo."), model);
    case "incomplete":
      return explain("model", t("The model output was incomplete.", "模型输出被截断或未完成。",
        "モデルの出力が不完全です。", "El modelo devolvió una respuesta incompleta."),
        t("Check output limits or choose another model.", "检查输出长度限制，或更换模型。",
          "出力上限を確認するか、別のモデルを選んでください。", "Revisa el límite de salida o elige otro modelo."));
    case "refused":
      return explain("model", t("The model declined the request.", "模型拒绝生成方案。",
        "モデルが要求を拒否しました。", "El modelo rechazó la solicitud."), edit);
    case "proposal_json":
      return explain("model", t("The model’s proposal was not valid JSON.", "模型已回复，但方案不是合法 JSON。",
        "提案が有効な JSON ではありません。", "La propuesta no es JSON válido."), json);
    case "proposal_size":
      return explain("model", t("The proposal exceeded 4096 characters.", "模型方案超过 4096 个字符。",
        "提案が 4096 文字を超えました。", "La propuesta superó los 4096 caracteres."), json);
    case "proposal_shape":
      return explain("model", t("Expected a, b, inside and control with integer width_um and thickness_um.",
        "方案需包含 a、b、inside、control 四组整数尺寸 width_um 和 thickness_um。",
        "a、b、inside、control には整数の width_um と thickness_um が必要です。",
        "Se requieren a, b, inside y control con width_um y thickness_um enteros."), edit);
    case "dimensions":
      return explain("model", t("A proposed width or thickness is outside 12–24 mm or 3–5 mm.",
        "方案超出范围：宽度须为 12–24 mm，厚度须为 3–5 mm。",
        "幅 12～24 mm または厚さ 3～5 mm の範囲外です。", "La anchura debe ser de 12–24 mm y el espesor de 3–5 mm."), edit);
    case "clearance":
      return explain("model", t("The inside candidate needs 25 µm clearance from every size limit.",
        "inside 方案未给宽度或厚度的上下限留足 25 µm 余量。",
        "inside の寸法には上下限から 25 µm の余裕が必要です。", "La propuesta inside requiere 25 µm de margen en cada límite."), edit);
    case "duplicate":
      return explain("model", t("Repeated dimensions. Four distinct sections are required.", "方案尺寸重复，需要四组不同的截面尺寸。",
        "寸法が重複しています。異なる断面が 4 つ必要です。", "Hay dimensiones repetidas. Se requieren cuatro secciones distintas."), edit);
    case "bands":
      return explain("model", t("The first grid did not follow the four thickness bands.",
        "首轮未按四个厚度区间分别选点。", "初回の案が4つの厚さ区間に対応していません。",
        "La primera propuesta no respetó los cuatro intervalos de espesor."), edit);
    case "decision":
      return explain("model", t("Could not confirm the planning step.", "未能确认本轮规划。",
        "計画ステップを確認できません。", "No se pudo confirmar la planificación."), verify);
  }
}
