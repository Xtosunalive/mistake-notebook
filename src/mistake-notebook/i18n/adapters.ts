export const ADAPTER_MESSAGES = {
  // Shared separators & labels
  "、": { en: ", ", ko: ", " },
  "，": { en: ", ", ko: ", " },
  "；": { en: "; ", ko: "; " },
  "{path}：{detail}": { en: "{path}: {detail}", ko: "{path}: {detail}" },

  // Markdown templates & rendering (markdown.ts)
  "原卷": { en: "Source Paper", ko: "원본 시험지" },
  "随卷错题本": { en: "Mistake Notebook", ko: "시험지 오답 노트" },
  "错题本": { en: "Mistake Notebook", ko: "오답 노트" },
  "题目": { en: "Questions", ko: "문제" },
  "未命名题目": { en: "Untitled Question", ko: "제목 없는 문제" },
  "手动标记答对": { en: "Marked correct manually", ko: "수동 정답 표시" },
  "手动标记答错": { en: "Marked wrong manually", ko: "수동 오답 표시" },
  "已掌握": { en: "Mastered", ko: "마스터함" },
  "已归档": { en: "Archived", ko: "보관됨" },
  "待重做": { en: "To Redo", ko: "다시 풀기" },
  "待巩固": { en: "Due for Consolidation", ko: "복습 예정" },
  "巩固中": { en: "Consolidating", ko: "복습 중" },
  "答案与解析": { en: "Answer & Explanation", ko: "정답 및 해설" },
  "答案：": { en: "Answer:", ko: "정답:" },
  "解析：": { en: "Explanation:", ko: "해설:" },
  "作答：": { en: "My Answer:", ko: "내 답안:" },
  "题库ID：": { en: "Question ID: ", ko: "문제 ID: " },
  "来源：": { en: "Source: ", ko: "출처: " },
  "知识点：": { en: "Topics: ", ko: "주제: " },
  "查看 Q{order}": { en: "View Q{order}", ko: "Q{order} 보기" },
  "随卷错题本：{link}": { en: "Mistake Notebook: {link}", ko: "시험지 오답 노트: {link}" },
  "原卷：{link}": { en: "Source Paper: {link}", ko: "원본 시험지: {link}" },
  "题干：{stem}": { en: "Stem: {stem}", ko: "문제: {stem}" },
  "上次作答：{answer}": { en: "Last answer: {answer}", ko: "이전 답안: {answer}" },
  "状态：{status}，已错 {lapses} 次": {
    en: "Status: {status}, missed {lapses} times",
    ko: "상태: {status}, 오답 {lapses}회",
  },
  "状态：{status}": { en: "Status: {status}", ko: "상태: {status}" },
  "下次重做：{date}": { en: "Next redo: {date}", ko: "다음 다시 풀기: {date}" },
  "下次复习：{date}": { en: "Next review: {date}", ko: "다음 복습: {date}" },
  "本卷暂无题目。": { en: "No questions in this paper yet.", ko: "이 시험지에 아직 문제가 없습니다." },
  "本卷当前没有待重做错题。": {
    en: "No mistakes currently pending redo in this paper.",
    ko: "이 시험지에 현재 다시 풀 오답이 없습니다.",
  },
  "暂无巩固中的题目。": { en: "No questions currently consolidating.", ko: "현재 복습 중인 문제가 없습니다." },
  "暂无已掌握题目。": { en: "No mastered questions yet.", ko: "아직 마스터한 문제가 없습니다." },
  "原卷 | 共 **{{total_count}}** 题 | 错 **{{wrong_count}}** 题 | 随卷错题本：{{notebook_link}}": {
    en: "Source Paper | Total **{{total_count}}** | Wrong **{{wrong_count}}** | Mistake Notebook: {{notebook_link}}",
    ko: "원본 시험지 | 총 **{{total_count}}**문제 | 오답 **{{wrong_count}}**문제 | 시험지 오답 노트: {{notebook_link}}",
  },
  "原卷：{{paper_link}} | 待重做 **{{active_count}}** | 巩固 **{{cleared_count}}** | 已掌握 **{{mastered_count}}** | 多次答错 **{{leech_count}}**": {
    en: "Source Paper: {{paper_link}} | To Redo **{{active_count}}** | Consolidating **{{cleared_count}}** | Mastered **{{mastered_count}}** | Repeatedly Missed **{{leech_count}}**",
    ko: "원본 시험지: {{paper_link}} | 다시 풀기 **{{active_count}}** | 복습 중 **{{cleared_count}}** | 마스터함 **{{mastered_count}}** | 반복 오답 **{{leech_count}}**",
  },
  "待重做（{{active_count}}）": { en: "To Redo ({{active_count}})", ko: "다시 풀기 ({{active_count}})" },
  "巩固中（{{cleared_count}}）": { en: "Consolidating ({{cleared_count}})", ko: "복습 중 ({{cleared_count}})" },
  "已掌握（{{mastered_count}}）": { en: "Mastered ({{mastered_count}})", ko: "마스터함 ({{mastered_count}})" },
  "请核对重练卷的题目起始位置": {
    en: "Please check where the questions section starts in the practice paper.",
    ko: "재연습 시험지의 문제 시작 위치를 확인해 주세요.",
  },
  "{heading} 题号、题库 ID、来源、题目内容或作答行不匹配，请核对重练卷": {
    en: "{heading}: question number, ID, source, content, or answer line does not match. Please check the practice paper.",
    ko: "{heading}: 문제 번호, 문제 ID, 출처, 문제 내용 또는 답안 줄이 일치하지 않습니다. 재연습 시험지를 확인해 주세요.",
  },
  "{heading} 出现额外内容，请核对重练卷": {
    en: "Unexpected extra content at {heading}. Please check the practice paper.",
    ko: "{heading}에 예상치 못한 추가 내용이 있습니다. 재연습 시험지를 확인해 주세요.",
  },
  "没有可导出的题目": { en: "No questions available to export.", ko: "내보낼 문제가 없습니다." },
  "学生卷": { en: "Student Paper", ko: "학생용 시험지" },
  "重练卷": { en: "Practice Paper", ko: "재연습 시험지" },
  "答案解析": { en: "Answer Key", ko: "정답 및 해설" },
  "重练解析卷": { en: "Practice Answer Key", ko: "재연습 해설지" },
  "范围：{scope} | 共 **{count}** 题": {
    en: "Scope: {scope} | Total **{count}** questions",
    ko: "범위: {scope} | 총 **{count}**문제",
  },
  "范围：{scope} | 共 **{count}** 题 | {link}": {
    en: "Scope: {scope} | Total **{count}** questions | {link}",
    ko: "범위: {scope} | 총 **{count}**문제 | {link}",
  },
  "按顺序作答；答案和解析在答案解析卷中。": {
    en: "Answer in order; answers and explanations are in the answer key.",
    ko: "순서대로 풀이하세요. 정답과 해설은 정답 및 해설지에 있습니다.",
  },
  "请按顺序作答，完成后用重练解析卷核对答案。": {
    en: "Answer in order, then check your work with the practice answer key.",
    ko: "순서대로 풀이한 뒤 재연습 해설지로 정답을 확인하세요.",
  },

  // Paper source (paper-source.ts)
  "文件索引尚未就绪，请稍后重试": {
    en: "File index is not ready yet. Please try again shortly.",
    ko: "파일 인덱스가 아직 준비되지 않았습니다. 잠시 후 다시 시도해 주세요.",
  },
  "原卷存在多个同编号的文件，请核对后重试": {
    en: "Multiple source paper files share the same ID. Please check and try again.",
    ko: "동일한 ID를 가진 원본 시험지 파일이 여러 개 있습니다. 확인 후 다시 시도해 주세요.",
  },
  "找不到身份匹配的原卷，请核对来源": {
    en: "Could not find a source paper matching this identity. Please check the source.",
    ko: "식별 정보가 일치하는 원본 시험지를 찾을 수 없습니다. 출처를 확인해 주세요.",
  },
  "原卷已变化，请重新打开": {
    en: "The source paper has changed. Please reopen it.",
    ko: "원본 시험지가 변경되었습니다. 다시 열어 주세요.",
  },

  // Practice backup (practice-backup.ts)
  "作答的卷号或题号与重练卷登记不符": {
    en: "Attempt paper ID or question ID does not match the practice paper registry.",
    ko: "풀이 기록의 시험지 ID 또는 문제 ID가 재연습 시험지 등록 정보와 일치하지 않습니다.",
  },
  "同一重练卷的同一题已有不同作答记录，请核对后再导入": {
    en: "A different attempt already exists for the same question in this practice paper. Please check before importing.",
    ko: "같은 재연습 시험지의 동일 문제에 다른 풀이 기록이 이미 있습니다. 확인 후 가져오세요.",
  },
  "备份资产角色冲突，重练卷不能作为其他笔记导入": {
    en: "Backup asset role conflict: a practice paper cannot be imported as another note type.",
    ko: "백업 자산 역할 충돌: 재연습 시험지는 다른 노트 유형으로 가져올 수 없습니다.",
  },
  "其他备份资产不能写入重练卷目录": {
    en: "Other backup assets cannot be written into the practice papers folder.",
    ko: "다른 백업 자산은 재연습 시험지 폴더에 저장할 수 없습니다.",
  },
  "重练卷备份的登记、角色或路径不符": {
    en: "Practice paper backup registry, role, or path does not match.",
    ko: "재연습 시험지 백업의 등록 정보, 역할 또는 경로가 일치하지 않습니다.",
  },
  "重练卷备份包含重复角色": {
    en: "Practice paper backup contains duplicate roles.",
    ko: "재연습 시험지 백업에 중복된 역할이 포함되어 있습니다.",
  },
  "多份重练卷占用同一路径": {
    en: "Multiple practice papers occupy the same file path.",
    ko: "여러 재연습 시험지가 동일한 경로를 사용하고 있습니다.",
  },
  "同一重练卷编号已有不同登记": {
    en: "A different registration already exists for the same practice paper ID.",
    ko: "동일한 재연습 시험지 ID에 다른 등록 정보가 이미 존재합니다.",
  },
  "重练卷备份的文件登记不完整": {
    en: "Practice paper backup file registration is incomplete.",
    ko: "재연습 시험지 백업의 파일 등록 정보가 불완전합니다.",
  },
  "重练卷备份缺少配对文件": {
    en: "Practice paper backup is missing its paired file.",
    ko: "재연습 시험지 백업에 짝이 되는 파일이 누락되었습니다.",
  },
  "重练卷备份核验失败：{reason}": {
    en: "Practice paper backup verification failed: {reason}",
    ko: "재연습 시험지 백업 검증 실패: {reason}",
  },
  "文件与登记路径不符": {
    en: "File does not match the registered path",
    ko: "파일이 등록된 경로와 일치하지 않습니다",
  },
  "备份文件核验失败，写入期间已变化或无法读取：{path}": {
    en: "Backup file verification failed; changed during write or unreadable: {path}",
    ko: "백업 파일 검증 실패. 쓰기 도중 변경되었거나 읽을 수 없습니다: {path}",
  },

  // Practice files (practice-files.ts)
  "{message}。以下文件已保留，请核对：{files}": {
    en: "{message}. The following files were kept for review: {files}",
    ko: "{message}. 다음 파일은 보존되었습니다. 확인해 주세요: {files}",
  },

  // Practice source (practice-source.ts)
  "重练卷目录路径无效": {
    en: "Invalid practice papers folder path.",
    ko: "재연습 시험지 폴더 경로가 올바르지 않습니다.",
  },
  "目标文件不存在": {
    en: "Target file does not exist.",
    ko: "대상 파일이 존재하지 않습니다.",
  },
  "文件内容与登记不一致，请重新读取": {
    en: "File content does not match the registry. Please reload it.",
    ko: "파일 내용이 등록 정보와 일치하지 않습니다. 다시 읽어 주세요.",
  },
  "重练卷文件路径无效": {
    en: "Invalid practice paper file path.",
    ko: "재연습 시험지 파일 경로가 올바르지 않습니다.",
  },
  "无法读取重练卷目录或文件，请稍后重试": {
    en: "Could not read practice papers folder or files. Please try again shortly.",
    ko: "재연습 시험지 폴더 또는 파일을 읽을 수 없습니다. 잠시 후 다시 시도해 주세요.",
  },
  "登记路径无效或两份文件使用了同一路径": {
    en: "Invalid registered path or both files use the same path.",
    ko: "등록 경로가 올바르지 않거나 두 파일이 같은 경로를 사용합니다.",
  },
  "原路径文件与登记不符或旧卷无法唯一核对，请找回原文件或重新生成": {
    en: "File at original path does not match registry or legacy paper cannot be uniquely verified. Restore the original file or regenerate.",
    ko: "원래 경로의 파일이 등록 정보와 일치하지 않거나 구형 시험지를 유일하게 검증할 수 없습니다. 원본 파일을 복원하거나 다시 생성하세요.",
  },
  "同一文件登记了不同身份，请核对": {
    en: "The same file is registered with conflicting identities. Please check.",
    ko: "동일한 파일에 서로 다른 식별 정보가 등록되어 있습니다. 확인해 주세요.",
  },
  "文件版本、生成时间或题数与登记不符": {
    en: "File schema, generation time, or question count does not match the registry.",
    ko: "파일 스키마, 생성 시각 또는 문제 수가 등록 정보와 일치하지 않습니다.",
  },
  "文件角色无效": {
    en: "Invalid file role.",
    ko: "파일 역할이 올바르지 않습니다.",
  },
  "同一编号的文件存在副本，请核对后重试": {
    en: "Duplicate files found with the same ID. Please check and try again.",
    ko: "동일한 ID의 파일 사본이 있습니다. 확인 후 다시 시도해 주세요.",
  },
  "重练卷和重练解析卷角色不符": {
    en: "Practice paper and answer key roles are swapped or mismatched.",
    ko: "재연습 시험지와 재연습 해설지의 역할이 일치하지 않습니다.",
  },
  "原路径已被其他文件占用，请找回原文件": {
    en: "Original path is occupied by another file. Please restore the original file.",
    ko: "원래 경로가 다른 파일에 의해 사용 중입니다. 원본 파일을 복원해 주세요.",
  },
  "缺少重练卷或重练解析卷，请找回原文件": {
    en: "Missing practice paper or answer key. Please restore the original file.",
    ko: "재연습 시험지 또는 재연습 해설지가 없습니다. 원본 파일을 복원해 주세요.",
  },

  // Topic analysis (topic-analysis.ts)
  "请在「模型设置」中开启自动整理，或手动开始分析": {
    en: "Enable auto-classification in Model Settings, or start analysis manually.",
    ko: "모델 설정에서 자동 분류를 켜거나 수동으로 분석을 시작해 주세요.",
  },
  "自动整理失败，请重试": {
    en: "Auto-classification failed. Please try again.",
    ko: "자동 분류에 실패했습니다. 다시 시도해 주세요.",
  },
  "AI 已补全 {count} 题": {
    en: "AI classified {count} questions",
    ko: "AI가 {count}문제를 분류했습니다",
  },
  "{count} 题待核对": {
    en: "{count} to review",
    ko: "{count}문제 확인 필요",
  },
  "{count} 题需手动标注": {
    en: "{count} need manual tagging",
    ko: "{count}문제 수동 태그 필요",
  },
  "本卷已全部分类": {
    en: "All questions in this paper are classified.",
    ko: "이 시험지의 모든 문제가 분류되었습니다.",
  },

  // Topic model (topic-model.ts)
  "请填写完整的模型接口地址": {
    en: "Please enter a complete model endpoint URL.",
    ko: "완전한 모델 API 엔드포인트 주소를 입력해 주세요.",
  },
  "远程模型接口需要 HTTPS，本机可使用 HTTP": {
    en: "Remote model endpoints require HTTPS; HTTP is only allowed for localhost.",
    ko: "원격 모델 엔드포인트는 HTTPS가 필요하며 로컬 호스트에서만 HTTP를 사용할 수 있습니다.",
  },
  "接口地址请只填写域名和路径，密钥请单独选择": {
    en: "Enter only the host and path in the endpoint URL; select the API key separately.",
    ko: "엔드포인트 주소에는 도메인과 경로만 입력하고 API 키는 별도로 선택해 주세요.",
  },
  "请填写模型名称": {
    en: "Please enter a model name.",
    ko: "모델 이름을 입력해 주세요.",
  },
  "找不到所选密钥，请重新设置": {
    en: "Selected secret could not be found. Please configure it again.",
    ko: "선택한 보안 키를 찾을 수 없습니다. 다시 설정해 주세요.",
  },
  "请升级 Obsidian 后配置模型": {
    en: "Please update Obsidian to configure model settings.",
    ko: "모델을 설정하려면 Obsidian을 업데이트해 주세요.",
  },
  "模型连接失败，请检查网络和接口地址": {
    en: "Failed to connect to the model. Check your network and endpoint URL.",
    ko: "모델 연결에 실패했습니다. 네트워크와 엔드포인트 주소를 확인해 주세요.",
  },
  "模型响应超时，请稍后重试": {
    en: "Model request timed out. Please try again shortly.",
    ko: "모델 응답 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요.",
  },
  "模型验证失败，请检查密钥和权限": {
    en: "Model authentication failed. Check your API key and permissions.",
    ko: "모델 인증에 실패했습니다. API 키와 권한을 확인해 주세요.",
  },
  "模型请求受限，请检查额度或稍后重试": {
    en: "Model rate limit reached. Check your quota or try again shortly.",
    ko: "모델 요청이 제한되었습니다. 할당량을 확인하거나 잠시 후 다시 시도해 주세요.",
  },
  "模型服务暂时不可用（HTTP {status}），请稍后重试": {
    en: "Model service is temporarily unavailable (HTTP {status}). Please try again shortly.",
    ko: "모델 서비스를 일시적으로 사용할 수 없습니다 (HTTP {status}). 잠시 후 다시 시도해 주세요.",
  },
  "模型请求失败（HTTP {status}），请检查接口与模型名称": {
    en: "Model request failed (HTTP {status}). Check the endpoint URL and model name.",
    ko: "모델 요청에 실패했습니다 (HTTP {status}). 엔드포인트 주소와 모델 이름을 확인해 주세요.",
  },
  "模型接口返回格式异常，请检查接口地址": {
    en: "Unexpected response format from model endpoint. Please check the URL.",
    ko: "모델 엔드포인트의 응답 형식이 올바르지 않습니다. 주소를 확인해 주세요.",
  },
  "模型未返回文本，请检查模型是否支持 Chat Completions": {
    en: "Model returned no text. Check whether the model supports Chat Completions.",
    ko: "모델이 텍스트를 반환하지 않았습니다. Chat Completions 지원 여부를 확인해 주세요.",
  },
  "分析已停止，请重新开始": {
    en: "Analysis was stopped. Please start again.",
    ko: "분석이 중지되었습니다. 다시 시작해 주세요.",
  },

  // Transaction (transaction.ts)
  "卷题关联": { en: "paper links", ko: "시험지-문제 연결" },
  "复习卡": { en: "review cards", ko: "복습 카드" },
  "卷子": { en: "papers", ko: "시험지" },
  "复习设置": { en: "review settings", ko: "복습 설정" },
  "每日统计": { en: "daily stats", ko: "일일 통계" },
  "知识点": { en: "topics", ko: "주제" },
  "重练卷清单": { en: "practice paper list", ko: "재연습 시험지 목록" },
  "删除恢复登记": { en: "deletion recovery log", ko: "삭제 복구 기록" },
  "导入撤销登记": { en: "import undo log", ko: "가져오기 실행 취소 기록" },
  "写入 {tables}": { en: "Saved {tables}", ko: "{tables} 저장" },
  "追加 {count} 条作答": { en: "Appended {count} attempts", ko: "풀이 기록 {count}건 추가" },
  "追加 {count} 条轮次": { en: "Appended {count} rounds", ko: "라운드 기록 {count}건 추가" },
  "同步 {count} 篇随卷错题本": { en: "Synced {count} mistake notebooks", ko: "시험지 오답 노트 {count}개 동기화" },
  "同步原卷": { en: "Synced source paper", ko: "원본 시험지 동기화" },
  "写入登记数据": { en: "Saved registry data", ko: "등록 데이터 저장" },
  "请先刷新，完成上一次保存": {
    en: "Please refresh first to finish the previous save.",
    ko: "이전 저장을 완료하려면 먼저 새로고침해 주세요.",
  },
  "原卷身份无法确认，内容与导入时不一致，请核对后再打开": {
    en: "The identity of the original paper cannot be confirmed and its content no longer matches the import. Please verify it before opening.",
    ko: "원본의 신원을 확인할 수 없고 내용이 가져오기 시점과 일치하지 않습니다. 확인 후 다시 열어 주세요.",
  },
  "无法识别记录类型": {
    en: "Unrecognized log record type.",
    ko: "인식할 수 없는 기록 유형입니다.",
  },
  "{path} 已被其他操作修改，请核对后恢复": {
    en: "{path} was modified by another operation. Please inspect before recovering.",
    ko: "{path} 파일이 다른 작업에 의해 수정되었습니다. 확인 후 복구해 주세요.",
  },
  "数据已被其他操作更新，请刷新后重试": {
    en: "Data was updated by another operation. Please refresh and try again.",
    ko: "데이터가 다른 작업에 의해 갱신되었습니다. 새로고침 후 다시 시도해 주세요.",
  },
  "保存日志中的文件操作与撤销登记不符，请核对后恢复": {
    en: "File actions in the save log do not match the undo registry. Please inspect before recovering.",
    ko: "저장 로그의 파일 작업이 가져오기 취소 등록과 일치하지 않습니다. 확인 후 복구해 주세요.",
  },

  // Store (store.ts)
  "知识点笔记保护已阻止本次变更：{detail}": {
    en: "Topic note protection blocked this change: {detail}",
    ko: "주제 노트 보호 기능으로 인해 이 변경이 차단되었습니다: {detail}",
  },
  "保存未完成：{scope}；刷新后将继续": {
    en: "Save incomplete: {scope}; will resume after refresh",
    ko: "저장 미완료: {scope}. 새로고침 후 이어서 진행됩니다",
  },
  "新建卷": { en: "New Paper", ko: "새 시험지" },
  "重练卷清单已变化，请刷新后重试": {
    en: "Practice paper list has changed. Please refresh and try again.",
    ko: "재연습 시험지 목록이 변경되었습니다. 새로고침 후 다시 시도해 주세요.",
  },
  "正在生成重练卷，请勿重复提交": {
    en: "Generating practice paper. Please do not submit again.",
    ko: "재연습 시험지를 생성 중입니다. 중복 요청하지 마세요.",
  },
  "题库已切换，请重新选题": {
    en: "Question bank has changed. Please select questions again.",
    ko: "문제 은행이 전환되었습니다. 문제를 다시 선택해 주세요.",
  },
  "题库已切换，请重新打开重练卷": {
    en: "Question bank has changed. Please reopen the practice paper.",
    ko: "문제 은행이 전환되었습니다. 재연습 시험지를 다시 열어 주세요.",
  },
  "重练卷清单已变化，请重新打开": {
    en: "Practice paper list has changed. Please reopen.",
    ko: "재연습 시험지 목록이 변경되었습니다. 다시 열어 주세요.",
  },
  "重练卷文件不可用：{reason}": {
    en: "Practice paper file is unavailable: {reason}",
    ko: "재연습 시험지 파일을 사용할 수 없습니다: {reason}",
  },
  "重练卷文件已变化，请重新读取并确认": {
    en: "Practice paper file has changed. Please reload and confirm.",
    ko: "재연습 시험지 파일이 변경되었습니다. 다시 읽고 확인해 주세요.",
  },
  "随卷错题本路径与重练卷冲突，请移开重练卷后重试": {
    en: "Mistake notebook path conflicts with a practice paper. Move the practice paper and try again.",
    ko: "시험지 오답 노트 경로가 재연습 시험지와 충돌합니다. 재연습 시험지를 이동한 뒤 다시 시도해 주세요.",
  },
  "题库或作答记录已变化，请重新核对": {
    en: "Question bank or attempt history has changed. Please recheck.",
    ko: "문제 은행 또는 풀이 기록이 변경되었습니다. 다시 확인해 주세요.",
  },
  "重练卷文件或登记已变化，请重新核对": {
    en: "Practice paper files or registry have changed. Please recheck.",
    ko: "재연습 시험지 파일 또는 등록 정보가 변경되었습니다. 다시 확인해 주세요.",
  },
  "原卷文件已存在：{path}": {
    en: "Source paper file already exists: {path}",
    ko: "원본 시험지 파일이 이미 존재합니다: {path}",
  },
  "随卷错题本文件已存在：{path}": {
    en: "Mistake notebook file already exists: {path}",
    ko: "시험지 오답 노트 파일이 이미 존재합니다: {path}",
  },
  "填写题目时保留以下结构。导入时插件会识别 Q 标题、题干、选项、答案、解析和标签。": {
    en: "Keep this structure when adding questions. On import, the plugin parses Q headings, stem, options, answer, explanation, and tags.",
    ko: "문제를 작성할 때 아래 구조를 유지하세요. 가져오기 시 플러그인이 Q 제목, 문제, 선택지, 정답, 해설 및 태그를 인식합니다.",
  },
  "题目标题": { en: "Question Title", ko: "문제 제목" },
  "题干内容": { en: "Question stem", ko: "문제 내용" },
  "选项一": { en: "Option 1", ko: "선택지 1" },
  "选项二": { en: "Option 2", ko: "선택지 2" },
  "解析内容": { en: "Explanation content", ko: "해설 내용" },
  "数据目录已切换，请刷新后重试": {
    en: "Data folder has changed. Please refresh and try again.",
    ko: "데이터 폴더가 변경되었습니다. 새로고침 후 다시 시도해 주세요.",
  },
  "{path} 解析失败：{error}": {
    en: "Failed to parse {path}: {error}",
    ko: "{path} 파싱 실패: {error}",
  },
  "导入撤销登记无法读取：{error}": {
    en: "Could not read import undo log: {error}",
    ko: "가져오기 실행 취소 기록을 읽을 수 없습니다: {error}",
  },
  "导入登记已变化，请刷新后重新操作": {
    en: "Import log has changed. Please refresh and try again.",
    ko: "가져오기 기록이 변경되었습니다. 새로고침 후 다시 시도해 주세요.",
  },
  "{path} 第 {line} 行解析失败：{error}": {
    en: "Failed to parse {path} at line {line}: {error}",
    ko: "{path}의 {line}번째 줄 파싱 실패: {error}",
  },
  "尚未确认入账，请刷新后核对作答记录：{error}": {
    en: "Save was not confirmed. Refresh and check your attempt history: {error}",
    ko: "저장이 확인되지 않았습니다. 새로고침 후 풀이 기록을 확인해 주세요: {error}",
  },
  "保存未完成：{scope}。刷新后将继续同步，请勿重复提交。{error}": {
    en: "Save incomplete: {scope}. Sync will resume after refresh; please do not resubmit. {error}",
    ko: "저장이 완료되지 않았습니다: {scope}. 새로고침 후 동기화가 이어서 진행되니 중복 제출하지 마세요. {error}",
  },
  "备份资产角色冲突，目标是重练卷：{path}": {
    en: "Backup asset role conflict: target is a practice paper ({path}).",
    ko: "백업 자산 역할 충돌: 대상이 재연습 시험지입니다 ({path}).",
  },
  "备份资产读取失败：{path}；{error}": {
    en: "Failed to read backup asset {path}: {error}",
    ko: "백업 자산 읽기 실패 ({path}): {error}",
  },
  "知识点笔记扫描失败，已停止备份：{error}": {
    en: "Topic note scan failed; backup stopped: {error}",
    ko: "주제 노트 스캔 실패로 백업이 중지되었습니다: {error}",
  },
  "重练卷登记路径无效，请核对后重新备份": {
    en: "Invalid practice paper registered path. Please check and back up again.",
    ko: "재연습 시험지 등록 경로가 올바르지 않습니다. 확인 후 다시 백업해 주세요.",
  },
  "重练卷状态未知，已暂停备份：{id}；{reason}": {
    en: "Practice paper status unknown; backup paused ({id}): {reason}",
    ko: "재연습 시험지 상태를 알 수 없어 백업이 일시 중지되었습니다 ({id}): {reason}",
  },
  "请先刷新，完成上一次保存后再预检": {
    en: "Please refresh to finish the previous save before previewing.",
    ko: "미리보기 전에 먼저 새로고침하여 이전 저장을 완료해 주세요.",
  },
  "重练卷文件或来源与当前题库冲突，请核对后重新导入": {
    en: "Practice paper files or sources conflict with the current question bank. Check and re-import.",
    ko: "재연습 시험지 파일 또는 출처가 현재 문제 은행과 충돌합니다. 확인 후 다시 가져오세요.",
  },
  "备份导回预检失败": {
    en: "Backup import preflight failed.",
    ko: "백업 복원 사전 검사에 실패했습니다.",
  },
  "{path} 在预检后新出现，请刷新后重新预检": {
    en: "{path} appeared after preflight. Please refresh and run preflight again.",
    ko: "{path} 파일이 사전 검사 이후 새로 생성되었습니다. 새로고침 후 다시 검사해 주세요.",
  },
  "题库或重练卷清单已变化，请重新预检": {
    en: "Question bank or practice paper list has changed. Please run preflight again.",
    ko: "문제 은행 또는 재연습 시험지 목록이 변경되었습니다. 다시 사전 검사해 주세요.",
  },
  "待恢复的原卷不存在": {
    en: "Source paper to recover does not exist.",
    ko: "복구할 원본 시험지가 존재하지 않습니다.",
  },
  "原卷已修改，已保留你的版本。请核对 {path}": {
    en: "Source paper was modified; your version was kept. Please check {path}",
    ko: "원본 시험지가 수정되어 사용자 버전을 유지했습니다. {path} 파일을 확인해 주세요",
  },
  "原卷已移动，请核对路径 {path}": {
    en: "Source paper was moved. Please check path {path}",
    ko: "원본 시험지가 이동되었습니다. 경로 {path}을(를) 확인해 주세요",
  },
  "已有卷子使用此路径，请换一个位置": {
    en: "Another paper already uses this path. Please choose another location.",
    ko: "이미 다른 시험지가 이 경로를 사용 중입니다. 다른 위치를 선택해 주세요.",
  },
  "随卷笔记身份不符，已跳过同步：{path}": {
    en: "Mistake notebook identity mismatch; sync skipped: {path}",
    ko: "시험지 오답 노트 식별 정보가 일치하지 않아 동기화를 건너뛰었습니다: {path}",
  },
  "删除恢复登记无法更新：{error}": {
    en: "Could not update deletion recovery log: {error}",
    ko: "삭제 복구 기록을 업데이트할 수 없습니다: {error}",
  },
  "删除恢复登记无法读取：{error}": {
    en: "Could not read deletion recovery log: {error}",
    ko: "삭제 복구 기록을 읽을 수 없습니다: {error}",
  },
  "删除登记已变化，请刷新后重新操作": {
    en: "Deletion log has changed. Please refresh and try again.",
    ko: "삭제 기록이 변경되었습니다. 새로고침 후 다시 시도해 주세요.",
  },
  "目标路径是重练卷文件，拒绝覆盖：{path}": {
    en: "Target path is a practice paper file; overwrite refused: {path}",
    ko: "대상 경로가 재연습 시험지 파일이므로 덮어쓰기를 거부했습니다: {path}",
  },
  "随卷笔记归属不明，拒绝覆盖，请核对：{path}": {
    en: "Mistake notebook ownership is unclear; overwrite refused. Please check: {path}",
    ko: "시험지 오답 노트의 소속이 불명확하여 덮어쓰기를 거부했습니다. 확인해 주세요: {path}",
  },
  "{path} 不是 Markdown 文件": {
    en: "{path} is not a Markdown file.",
    ko: "{path}은(는) Markdown 파일이 아닙니다.",
  },
  "文件已修改，请核对 {path}": {
    en: "File was modified. Please check {path}",
    ko: "파일이 수정되었습니다. {path}을(를) 확인해 주세요",
  },
  "随卷笔记路径与原卷冲突": {
    en: "Mistake notebook path conflicts with a source paper.",
    ko: "시험지 오답 노트 경로가 원본 시험지와 충돌합니다.",
  },
  "随卷模板身份字段冲突，请核对 {path}": {
    en: "Mistake notebook template identity fields conflict. Please check {path}",
    ko: "시험지 오답 노트 템플릿의 식별 필드가 충돌합니다. {path}을(를) 확인해 주세요",
  },
  "卷子不存在": {
    en: "Paper does not exist.",
    ko: "시험지가 존재하지 않습니다.",
  },
  "目标文件已存在：{path}。请先确认这是否是同一份卷子，再更换标题或整理旧文件": {
    en: "Target file already exists: {path}. Confirm whether this is the same paper, then rename it or clean up the old file.",
    ko: "대상 파일이 이미 존재합니다: {path}. 같은 시험지인지 확인한 뒤 제목을 변경하거나 기존 파일을 정리해 주세요.",
  },
  "题库已存在相同题干": {
    en: "A question with the same stem already exists in the bank.",
    ko: "문제 은행에 동일한 문제 내용이 이미 존재합니다.",
  },
  "单题": { en: "Question", ko: "단일 문제" },
  "没有可导入的题目": {
    en: "No questions to import.",
    ko: "가져올 문제가 없습니다.",
  },
  "请补齐标准答案后再导入": {
    en: "Please fill in the standard answer for all questions before importing.",
    ko: "가져오기 전에 모든 문제의 정답을 입력해 주세요.",
  },
  "「{title}」已导入过。如需再次导入，请先修改标题或内容": {
    en: "\"{title}\" has already been imported. Change the title or content to import it again.",
    ko: "「{title}」은(는) 이미 가져왔습니다. 다시 가져오려면 제목이나 내용을 수정해 주세요.",
  },
  "导入来源不存在：{path}": {
    en: "Import source does not exist: {path}",
    ko: "가져오기 원본이 존재하지 않습니다: {path}",
  },
  "导入来源必须是 Markdown 文件：{path}": {
    en: "Import source must be a Markdown file: {path}",
    ko: "가져오기 원본은 Markdown 파일이어야 합니다: {path}",
  },
  "该 Markdown 已经登记为一份卷子：{path}": {
    en: "This Markdown file is already registered as a paper: {path}",
    ko: "이 Markdown 파일은 이미 시험지로 등록되어 있습니다: {path}",
  },
  "这是重练文件，不能作为原卷导入": {
    en: "This is a practice paper file and cannot be imported as a source paper.",
    ko: "재연습 파일은 원본 시험지로 가져올 수 없습니다.",
  },
  "原卷已修改，请重新读取并检查后导入": {
    en: "Source paper was modified. Reload and review before importing.",
    ko: "원본 시험지가 수정되었습니다. 다시 읽고 확인한 뒤 가져오세요.",
  },
  "该文件已关联卷子，请选择其他文件": {
    en: "This file is already linked to a paper. Please choose another file.",
    ko: "이 파일은 이미 시험지에 연결되어 있습니다. 다른 파일을 선택해 주세요.",
  },
  "目标错题本已存在：{path}。请先确认是否重复导入": {
    en: "Target mistake notebook already exists: {path}. Please check for duplicate import.",
    ko: "대상 오답 노트가 이미 존재합니다: {path}. 중복 가져오기인지 확인해 주세요.",
  },
  "原卷标识已存在：{id}。请新建一份原卷再导入": {
    en: "Paper ID already exists: {id}. Please create a new source paper to import.",
    ko: "원본 시험지 ID가 이미 존재합니다: {id}. 새 시험지를 만든 뒤 가져오세요.",
  },
  "导入撤销登记无法更新：{error}": {
    en: "Could not update import undo log: {error}",
    ko: "가져오기 실행 취소 기록을 업데이트할 수 없습니다: {error}",
  },
  "首作答对；不收录错题本": {
    en: "First attempt correct; not added to mistake notebook",
    ko: "첫 풀이 정답, 오답 노트에 추가하지 않음",
  },
  "首作答对；保留该题既有复习状态": {
    en: "First attempt correct; existing review state kept",
    ko: "첫 풀이 정답, 기존 복습 상태 유지",
  },
  "知识点笔记目标冲突，请改名后重试：{first}、{second}": {
    en: "Topic note target conflict. Rename and try again: {first}, {second}",
    ko: "주제 노트 대상 경로가 충돌합니다. 이름을 변경한 뒤 다시 시도해 주세요: {first}, {second}",
  },
  "{path} 已存在，未覆盖": {
    en: "{path} already exists; not overwritten.",
    ko: "{path} 파일이 이미 존재하여 덮어쓰지 않았습니다.",
  },
  "知识点笔记与重练卷冲突，请核对文件": {
    en: "Topic note conflicts with a practice paper. Please check the file.",
    ko: "주제 노트가 재연습 시험지와 충돌합니다. 파일을 확인해 주세요.",
  },
  "知识点笔记迁移失败：{error}；回滚失败：{rollback}": {
    en: "Topic note migration failed: {error}; rollback failed: {rollback}",
    ko: "주제 노트 이동 실패: {error}; 롤백 실패: {rollback}",
  },
  "知识点笔记登记表保存失败，请刷新后重试": {
    en: "Failed to save topic note registry. Please refresh and try again.",
    ko: "주제 노트 등록부 저장에 실패했습니다. 새로고침 후 다시 시도해 주세요.",
  },
  "发现可认领的笔记，确认后才建立语义实体和关联。": {
    en: "Found a claimable note. Confirm to create the topic entity and link it.",
    ko: "연결 가능한 노트를 찾았습니다. 확인 후 주제 항목과 연결을 생성합니다.",
  },
  "这个知识点还没有登记为语义实体。": {
    en: "This topic has not been registered as an entity yet.",
    ko: "이 주제는 아직 항목으로 등록되지 않았습니다.",
  },
  "登记的笔记文件已不在库中，可找回文件后重试。": {
    en: "The registered note file is no longer in the vault. Restore it and try again.",
    ko: "등록된 노트 파일이 볼트에 없습니다. 파일을 복원한 뒤 다시 시도해 주세요.",
  },
  "还没有知识点笔记。": {
    en: "No topic note yet.",
    ko: "아직 주제 노트가 없습니다.",
  },
  "发现可认领的笔记，确认后才建立关联。": {
    en: "Found a claimable note. Confirm to link it.",
    ko: "연결 가능한 노트를 찾았습니다. 확인 후 연결합니다.",
  },
  "知识点实体创建失败，请重试": {
    en: "Failed to create topic entity. Please try again.",
    ko: "주제 항목 생성에 실패했습니다. 다시 시도해 주세요.",
  },
  "{path} 已存在（仅大小写不同），未覆盖": {
    en: "{path} already exists (case-only difference); not overwritten.",
    ko: "{path} 파일이 이미 존재합니다(대소문자만 다름). 덮어쓰지 않았습니다.",
  },
  "找不到要认领的笔记：{path}": {
    en: "Could not find the note to claim: {path}",
    ko: "연결할 노트를 찾을 수 없습니다: {path}",
  },
  "这个知识点已有关联笔记，请先处理冲突": {
    en: "This topic already has a linked note. Please resolve the conflict first.",
    ko: "이 주제에는 이미 연결된 노트가 있습니다. 먼저 충돌을 해결해 주세요.",
  },
  "这是重练文件，不能被认领为知识点笔记": {
    en: "This is a practice paper file and cannot be claimed as a topic note.",
    ko: "재연습 파일은 주제 노트로 연결할 수 없습니다.",
  },
  "笔记 ID 已被其他文件使用：{id}": {
    en: "Note ID is already used by another file: {id}",
    ko: "노트 ID가 이미 다른 파일에서 사용 중입니다: {id}",
  },
  "题目刚被其他操作更新，请刷新后重新作答": {
    en: "This question was just updated by another action. Please refresh and answer again.",
    ko: "다른 작업으로 문제가 방금 업데이트되었습니다. 새로고침 후 다시 풀이해 주세요.",
  },
  "找不到这道题或关联卷子，请刷新后重试": {
    en: "Could not find this question or its linked paper. Please refresh and try again.",
    ko: "이 문제 또는 연결된 시험지를 찾을 수 없습니다. 새로고침 후 다시 시도해 주세요.",
  },
  "题目刚被其他操作更新，请刷新后重新操作": {
    en: "This question was just updated by another action. Please refresh and try again.",
    ko: "다른 작업으로 문제가 방금 업데이트되었습니다. 새로고침 후 다시 시도해 주세요.",
  },
  "找不到复习记录，请刷新后重试": {
    en: "Could not find the review record. Please refresh and try again.",
    ko: "복습 기록을 찾을 수 없습니다. 새로고침 후 다시 시도해 주세요.",
  },
  "待评作答": { en: "Pending answer", ko: "평가 대기 답안" },
} as const satisfies Record<string, { en: string; ko: string }>;
