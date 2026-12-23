# src/app/retrosyn

RetroSyn 业务应用层（骨架阶段只含 config / permission）。

后续按 docs/retrosyn/08-backend-structure.md 增加：
- `dao/`：project / route / step / experiment / event / attachment / note / note_link / message / job / provider / settings / llm-profile / compute-profile / feedback / share
- `services/`：对应业务服务、job-dispatcher、provider pool、LLM 编排、OCR 识别编排、url-guard
- `utils/`：smiles / stoich / route-graph / constants / errors
