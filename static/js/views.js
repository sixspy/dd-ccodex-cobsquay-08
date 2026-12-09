/* global Vue */
(function () {
  const { defineComponent } = Vue;

  const LoginView = defineComponent({
    name: "LoginView",
    props: ["api"],
    emits: ["login", "toast"],
    data() {
      return {
        username: "quay01",
        password: "quay01",
        loading: false,
        health: null,
      };
    },
    mounted() {
      this.api.health().then((h) => (this.health = h)).catch(() => {});
    },
    methods: {
      async submit() {
        this.loading = true;
        try {
          const user = await this.api.login(this.username, this.password);
          this.$emit("login", user);
        } catch (e) {
          this.$emit("toast", e.message || "登录失败");
        } finally {
          this.loading = false;
        }
      },
    },
    template: `
    <section class="panel login-panel">
      <h1>码头值班登录</h1>
      <p class="muted">账号 quay01 / quay01 · COBS/SLIP 填充帧遥测</p>
      <form class="form-grid" @submit.prevent="submit">
        <label>值班账号<input v-model="username" autocomplete="username" /></label>
        <label>口令<input v-model="password" type="password" autocomplete="current-password" /></label>
        <button class="primary" :disabled="loading">{{ loading ? '校验中…' : '进入控制台' }}</button>
      </form>
      <p class="footnote" v-if="health">服务状态 {{ health.status }} · 库 {{ health.db }}</p>
    </section>`,
  });

  const FeedView = defineComponent({
    name: "FeedView",
    props: ["api"],
    emits: ["toast"],
    data() {
      return {
        berths: [],
        feeds: [],
        form: { berth_id: 1, hoist_label: "HOIST-01", payload: "QCARGO-吊具姿态|北岸|序列001" },
        lastResult: null,
      };
    },
    async mounted() {
      await this.refresh();
    },
    methods: {
      async refresh() {
        try {
          const b = await this.api.berths();
          this.berths = b.items || [];
          if (this.berths.length && !this.form.berth_id) {
            this.form.berth_id = this.berths[0].id;
          }
          const f = await this.api.feeds();
          this.feeds = f.items || [];
        } catch (e) {
          this.$emit("toast", e.message);
        }
      },
      async submitFeed() {
        try {
          const res = await this.api.feed({
            berth_id: Number(this.form.berth_id),
            hoist_label: this.form.hoist_label,
            payload: this.form.payload,
          });
          this.lastResult = res;
          this.$emit("toast", res.ok ? "投喂成功，已生成 SLIP 帧" : "投喂失败");
          await this.refresh();
        } catch (e) {
          this.$emit("toast", e.message);
        }
      },
    },
    computed: {
      helpHtml() {
        return window.CobsquayHelp ? window.CobsquayHelp.renderHelp("feed") : "";
      },
    },
    template: `
    <section class="split">
      <div class="panel">
        <h2>吊次遥测投喂</h2>
        <p class="muted">明文载荷经 COBS 再 SLIP 封帧，供沙箱试解与正式升册。</p>
        <form class="form-grid" @submit.prevent="submitFeed">
          <label>泊位
            <select v-model="form.berth_id">
              <option v-for="b in berths" :key="b.id" :value="b.id">{{ b.code }} · {{ b.name }}</option>
            </select>
          </label>
          <label>吊具标号<input v-model="form.hoist_label" /></label>
          <label>载荷文本<textarea v-model="form.payload" rows="4"></textarea></label>
          <button class="primary">生成填充帧并入库</button>
        </form>
        <div v-if="lastResult && lastResult.ok" class="result-card">
          <h3>最近帧摘要</h3>
          <p>feed #{{ lastResult.feed_id }} · 长 {{ lastResult.stuffed_len }} 字节</p>
          <pre class="hex">{{ lastResult.stuffed_hex }}</pre>
        </div>
        <div v-html="helpHtml"></div>
      </div>
      <div class="panel table-panel">
        <h3>近期投喂</h3>
        <table>
          <thead><tr><th>ID</th><th>泊位</th><th>吊具</th><th>预览</th><th>时间</th></tr></thead>
          <tbody>
            <tr v-for="row in feeds" :key="row.id">
              <td>{{ row.id }}</td><td>{{ row.berth_code }}</td><td>{{ row.hoist_label }}</td>
              <td class="mono">{{ row.payload_preview }}</td><td>{{ row.created_at }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>`,
  });

  const SandboxView = defineComponent({
    name: "SandboxView",
    props: ["api"],
    emits: ["toast"],
    data() {
      return {
        feeds: [],
        frameHex: "",
        feedId: null,
        result: null,
        cuts: [],
      };
    },
    async mounted() {
      try {
        const f = await this.api.feeds();
        this.feeds = f.items || [];
        if (this.feeds[0]) {
          this.feedId = this.feeds[0].id;
          this.frameHex = this.feeds[0].stuffed_hex;
        }
        const c = await this.api.cuts();
        this.cuts = c.items || [];
      } catch (e) {
        this.$emit("toast", e.message);
      }
    },
    methods: {
      pickFeed(id) {
        const row = this.feeds.find((x) => x.id === id);
        if (row) this.frameHex = row.stuffed_hex;
      },
      async runDecode() {
        try {
          this.result = await this.api.sandbox({ frame_hex: this.frameHex, feed_id: this.feedId });
          this.$emit("toast", this.result.decode_ok ? "沙箱试解通过" : "试解失败，见详情");
        } catch (e) {
          this.$emit("toast", e.message);
        }
      },
      async probeCut(id) {
        try {
          const r = await this.api.cutProbe(id, { frame_hex: this.frameHex });
          this.$emit("toast", "刀" + id + " → " + r.status);
        } catch (e) {
          this.$emit("toast", e.message);
        }
      },
      async loadSample() {
        try {
          const s = await this.api.slotSample();
          // 样本合并载荷封帧后作为待试解文本，可直接试解交错 ESC 帧。
          this.frameHex = s.stuffed_hex || s.combined_payload_hex;
          this.$emit("toast", "已载入样本 " + s.sample_id + "（封帧后试解）");
        } catch (e) {
          this.$emit("toast", e.message);
        }
      },
    },
    template: `
    <section class="panel">
      <h2>填充帧沙箱</h2>
      <p class="muted">在此试解 SLIP+COBS，不写正式吊次册；刀8 为实探，其余刀返回 pending。</p>
      <div class="sandbox-grid">
        <label>关联投喂
          <select v-model="feedId" @change="pickFeed(Number(feedId))">
            <option v-for="f in feeds" :key="f.id" :value="f.id">#{{ f.id }} {{ f.hoist_label }}</option>
          </select>
        </label>
        <label>帧十六进制<textarea v-model="frameHex" rows="6" class="mono"></textarea></label>
        <div class="inline-form">
          <button class="primary" @click="runDecode">试解帧</button>
          <button class="ghost" @click="loadSample">载入样本 QY-ESC-CROSS-08</button>
        </div>
      </div>
      <div v-if="result" class="result-card" :class="{ ok: result.decode_ok, bad: !result.decode_ok }">
        <h3>试解结果</h3>
        <p>通过：{{ result.decode_ok ? '是' : '否' }}</p>
        <p v-if="result.slip_error">SLIP：{{ result.slip_error }}</p>
        <p v-if="result.cobs_error">COBS：{{ result.cobs_error }}</p>
        <p v-if="result.roundtrip">往返载荷 {{ result.roundtrip.payload_hex }}</p>
      </div>
      <div class="cuts-grid">
        <button v-for="c in cuts" :key="c.cut_id" class="ghost" @click="probeCut(c.cut_id)">
          刀{{ c.cut_id }} {{ c.title }}
        </button>
      </div>
    </section>`,
  });

  const FormalView = defineComponent({
    name: "FormalView",
    props: ["api"],
    emits: ["toast"],
    data() {
      return {
        items: [],
        feeds: [],
        feedId: "",
        versionId: 1,
        policy: "first_wins",
        lastResult: null,
      };
    },
    async mounted() {
      await this.load();
      try {
        const f = await this.api.feeds();
        this.feeds = f.items || [];
      } catch (e) {
        /* ignore */
      }
    },
    methods: {
      async load() {
        try {
          const res = await this.api.formalList();
          this.items = res.items || [];
        } catch (e) {
          this.$emit("toast", e.message);
        }
      },
      async commit() {
        try {
          const res = await this.api.formalCommit({
            feed_id: Number(this.feedId),
            frame_version_id: Number(this.versionId),
            policy: this.policy,
          });
          this.lastResult = res;
          if (res.ok) {
            this.$emit("toast", "已写入正式册 序" + res.sequence_no);
          } else if (res.pending_review) {
            this.$emit("toast", "乙路径：已堆拒帧廊草稿，正式区零增，待值班裁定");
          } else {
            this.$emit("toast", "拒收：" + (res.error || "失败"));
          }
          await this.load();
        } catch (e) {
          this.$emit("toast", e.message);
        }
      },
      pickFeed(id) {
        const row = this.feeds.find((x) => x.id === Number(id));
        if (row) this.feedId = row.id;
      },
    },
    computed: {
      twinCount() {
        const grouped = {};
        for (const row of this.items) {
          if (row.slot_key) {
            grouped[row.slot_key] = (grouped[row.slot_key] || 0) + 1;
          }
        }
        return Object.values(grouped).filter((n) => n > 1).length;
      },
    },
    template: `
    <section class="panel">
      <h2>正式吊次册</h2>
      <p class="muted">仅 decode 通过且版本已登记之投喂可升册；交错 ESC 同槽至多一笔。</p>
      <div class="inline-form">
        <label>投喂 ID<input v-model="feedId" /></label>
        <label>帧版本<input v-model="versionId" type="number" min="1" /></label>
        <label>当班路径
          <select v-model="policy">
            <option value="first_wins">甲 · 先到落账后到拒</option>
            <option value="review">乙 · 草稿待裁定</option>
          </select>
        </label>
        <button class="primary" @click="commit">确认升册</button>
        <button class="ghost" @click="load">刷新</button>
      </div>
      <div v-if="lastResult" class="result-card" :class="{ ok: lastResult.ok, bad: !lastResult.ok, warn: lastResult.pending_review }">
        <p>{{ lastResult.ok ? '已入正式册' : (lastResult.pending_review ? '已堆草稿，待裁定' : '拒收') }} · 槽位 {{ lastResult.slot_key || '无' }} · 正式区净增 {{ lastResult.formal_delta }}</p>
        <p v-if="lastResult.error" class="mono">error: {{ lastResult.error }}</p>
      </div>
      <div v-if="twinCount" class="result-card bad">
        <p>⚠ 正式区检出 {{ twinCount }} 个同槽双胞胎，请到「交错防双写」页复盘。</p>
      </div>
      <table>
        <thead><tr><th>序</th><th>泊位</th><th>吊具</th><th>槽位</th><th>版本</th><th>载荷</th><th>时间</th></tr></thead>
        <tbody>
          <tr v-for="row in items" :key="row.id">
            <td>{{ row.sequence_no }}</td>
            <td>{{ row.berth_code }}</td>
            <td>{{ row.hoist_label }}</td>
            <td class="mono">{{ row.slot_key || '-' }}</td>
            <td>{{ row.version_label }}</td>
            <td class="mono">{{ row.payload_hex }}</td>
            <td>{{ row.committed_at }}</td>
          </tr>
        </tbody>
      </table>
    </section>`,
  });

  const RefuseView = defineComponent({
    name: "RefuseView",
    props: ["api"],
    emits: ["toast"],
    data() {
      return { items: [], summary: {}, probeHex: "c0c0", drafts: [], adjudications: [] };
    },
    async mounted() {
      await this.reload();
    },
    methods: {
      async reload() {
        try {
          const res = await this.api.refuseList();
          this.items = res.items || [];
          this.summary = res.summary || {};
          const slots = await this.api.slotList();
          this.drafts = slots.drafts || [];
          this.adjudications = slots.adjudications || [];
        } catch (e) {
          this.$emit("toast", e.message);
        }
      },
      async probe() {
        try {
          await this.api.refuseProbe({ frame_hex: this.probeHex, source: "ui" });
          this.$emit("toast", "已探测帧");
          await this.reload();
        } catch (e) {
          this.$emit("toast", e.message);
        }
      },
      async adopt(slotKey, choice) {
        try {
          const res = await this.api.slotAdjudicate({ slot_key: slotKey, choice });
          this.$emit("toast", res.ok ? "裁定完成：" + choice + " 路入正式册" : res.error || "裁定失败");
          await this.reload();
        } catch (e) {
          this.$emit("toast", e.message);
        }
      },
    },
    computed: {
      pendingDrafts() {
        return this.drafts.filter((d) => d.status === "draft");
      },
      draftSlots() {
        const groups = {};
        for (const d of this.pendingDrafts) {
          (groups[d.slot_key] = groups[d.slot_key] || []).push(d);
        }
        return Object.entries(groups).map(([slot_key, rows]) => ({ slot_key, rows }));
      },
    },
    template: `
    <section class="panel">
      <h2>拒帧廊</h2>
      <p class="muted">展示被拒帧与原因，禁止与正式册混读假绿；乙路径草稿在此待裁定。</p>
      <p>累计 {{ summary.total || 0 }} 条 · 草稿 {{ pendingDrafts.length }} 笔</p>

      <div v-if="draftSlots.length" class="draft-zone">
        <h3>交错 ESC 拒帧廊草稿（裁定前正式区零增）</h3>
        <div v-for="grp in draftSlots" :key="grp.slot_key" class="draft-group">
          <p class="mono">槽位 {{ grp.slot_key }} · 草稿 {{ grp.rows.length }} 笔</p>
          <table>
            <thead><tr><th>草稿</th><th>投喂</th><th>段</th><th>策略</th><th>状态</th></tr></thead>
            <tbody>
              <tr v-for="d in grp.rows" :key="d.id">
                <td>{{ d.id }}</td>
                <td>feed #{{ d.feed_id }} · {{ d.hoist_label }}</td>
                <td class="mono">{{ d.segment || '-' }}</td>
                <td>{{ d.policy }}</td>
                <td><span class="pill warn">{{ d.status }}</span></td>
              </tr>
            </tbody>
          </table>
          <div class="inline-form" v-if="grp.rows.length >= 2">
            <button class="primary" @click="adopt(grp.slot_key, 'first')">裁定：先到入册</button>
            <button class="ghost" @click="adopt(grp.slot_key, 'second')">裁定：后到入册</button>
          </div>
          <p v-else class="muted">仅一笔草稿，待对段到达后再裁定。</p>
        </div>
      </div>

      <div class="inline-form">
        <input v-model="probeHex" class="mono wide" />
        <button @click="probe">探测并登记</button>
      </div>
      <table>
        <thead><tr><th>来源</th><th>原因</th><th>说明</th><th>帧</th></tr></thead>
        <tbody>
          <tr v-for="row in items" :key="row.id">
            <td>{{ row.source }}</td>
            <td><span class="pill bad">{{ row.display_status }}</span></td>
            <td>{{ row.reason_text }}</td>
            <td class="mono small">{{ row.frame_hex }}</td>
          </tr>
        </tbody>
      </table>
    </section>`,
  });

  const LinePerfView = defineComponent({
    name: "LinePerfView",
    props: ["api"],
    emits: ["toast"],
    data() {
      return {
        board: { samples: [], aggregate: {} },
        form: { berth_id: 1, bps: 110000, budget_bps: 128000 },
        berths: [],
      };
    },
    async mounted() {
      try {
        const b = await this.api.berths();
        this.berths = b.items || [];
      } catch (e) {
        /* ignore */
      }
      await this.refresh();
    },
    methods: {
      async refresh() {
        try {
          this.board = await this.api.lineBoard();
        } catch (e) {
          this.$emit("toast", e.message);
        }
      },
      async sample() {
        try {
          await this.api.lineSample({
            berth_id: Number(this.form.berth_id),
            bps: Number(this.form.bps),
            budget_bps: Number(this.form.budget_bps),
          });
          this.$emit("toast", "已记录线速采样");
          await this.refresh();
        } catch (e) {
          this.$emit("toast", e.message);
        }
      },
    },
    template: `
    <section class="panel">
      <h2>线速稳定板</h2>
      <p class="muted">对比预算线速与实测，越阈不得标齐套绿。</p>
      <div class="stats">
        <div class="stat">均值 {{ Number(board.aggregate.avg_bps || 0).toFixed(0) }} bps</div>
        <div class="stat">峰值 {{ Number(board.aggregate.peak_bps || 0).toFixed(0) }} bps</div>
        <div class="stat">越阈次数 {{ board.aggregate.over_count || 0 }}</div>
        <div class="stat" :class="{ warn: (board.slot_conflict && board.slot_conflict.twin_slots) }">
          槽位冲突 {{ board.slot_conflict ? (board.slot_conflict.twin_slots + board.slot_conflict.pending_drafts) : 0 }}
        </div>
      </div>
      <p v-if="board.slot_conflict && (board.slot_conflict.twin_slots || board.slot_conflict.pending_drafts)" class="result-card bad">
        ⚠ 同槽冲突未清（双胞胎 {{ board.slot_conflict.twin_slots }} / 待裁定 {{ board.slot_conflict.pending_drafts }}），冲突泊位齐套灯已压暗，禁止点齐套绿。
      </p>
      <div class="inline-form">
        <select v-model="form.berth_id">
          <option v-for="b in berths" :key="b.id" :value="b.id">{{ b.code }}</option>
        </select>
        <input v-model="form.bps" type="number" placeholder="实测 bps" />
        <input v-model="form.budget_bps" type="number" placeholder="预算 bps" />
        <button class="primary" @click="sample">录入采样</button>
      </div>
      <table>
        <thead><tr><th>泊位</th><th>实测</th><th>预算</th><th>稳定</th><th>齐套</th><th>时间</th></tr></thead>
        <tbody>
          <tr v-for="s in board.samples" :key="s.id">
            <td>{{ s.berth_code }} <span v-if="s.slot_conflict" class="pill bad">冲突</span></td>
            <td>{{ s.bps }}</td>
            <td>{{ s.budget_bps }}</td>
            <td>{{ s.stable_label }}</td>
            <td><span :class="['pill', s.kit_green_effective ? 'ok' : 'warn']">{{ s.kit_label }}</span></td>
            <td>{{ s.sampled_at }}</td>
          </tr>
        </tbody>
      </table>
    </section>`,
  });

  const SlotGuardView = defineComponent({
    name: "SlotGuardView",
    props: ["api"],
    emits: ["toast"],
    data() {
      return {
        status: null,
        sample: null,
        slots: [],
        feeds: [],
        policy: "first_wins",
        lastPair: null,
        busy: false,
      };
    },
    async mounted() {
      await this.refresh();
    },
    methods: {
      async refresh() {
        try {
          const s = await this.api.slotSample();
          this.sample = s;
          this.status = await this.api.slotStatus();
          const l = await this.api.slotList();
          this.slots = l.items || [];
          const f = await this.api.feeds();
          this.feeds = f.items || [];
        } catch (e) {
          this.$emit("toast", e.message);
        }
      },
      async runPair() {
        if (!this.sample) return;
        this.busy = true;
        try {
          // 左段先写、右段再写，两段各自解码都落在同一槽 slot:8。
          const a = await this.api.feed({
            berth_id: this.sample.berth_id,
            hoist_label: "SLOT8-LEFT",
            payload: "hex:" + this.sample.segments.left,
          });
          const b = await this.api.feed({
            berth_id: this.sample.berth_id,
            hoist_label: "SLOT8-RIGHT",
            payload: "hex:" + this.sample.segments.right,
          });
          this.lastPair = { left: a.feed_id, right: b.feed_id, policy: this.policy };
          this.$emit("toast", "已投喂两段 ESC（feed " + a.feed_id + " / " + b.feed_id + "），请逐笔确认升册");
          await this.refresh();
        } catch (e) {
          this.$emit("toast", e.message);
        } finally {
          this.busy = false;
        }
      },
      async commitPair() {
        if (!this.lastPair) return;
        try {
          const r1 = await this.api.formalCommit({
            feed_id: this.lastPair.left,
            frame_version_id: 1,
            policy: this.policy,
          });
          const r2 = await this.api.formalCommit({
            feed_id: this.lastPair.right,
            frame_version_id: 1,
          });
          const msg =
            "左：" + (r1.ok ? "入册序" + r1.sequence_no : r1.pending_review ? "堆草稿" : "拒收(" + r1.error + ")") +
            " · 右：" + (r2.ok ? "入册序" + r2.sequence_no : r2.pending_review ? "堆草稿" : "拒收(" + r2.error + ")");
          this.$emit("toast", msg);
          await this.refresh();
        } catch (e) {
          this.$emit("toast", e.message);
        }
      },
      async adjudicate(choice) {
        if (!this.sample) return;
        try {
          const res = await this.api.slotAdjudicate({ slot_key: this.sample.slot_key, choice });
          this.$emit("toast", res.ok ? "裁定完成，仅一路入册" : res.error || "裁定失败");
          await this.refresh();
        } catch (e) {
          this.$emit("toast", e.message);
        }
      },
    },
    computed: {
      policyLabel() {
        return this.policy === "first_wins" ? "甲 · 先到落账后到拒" : "乙 · 草稿待裁定";
      },
    },
    template: `
    <section class="panel">
      <h2>交错 ESC 防双写 · 甲二泊位</h2>
      <p class="muted">样本 {{ sample ? sample.sample_id : 'QY-ESC-CROSS-08' }} · 两段 ESC 盖住同一槽 {{ sample ? sample.slot_key : '' }}；正式册只许一笔。</p>

      <div class="inline-form">
        <label>当班路径
          <select v-model="policy">
            <option value="first_wins">甲 · 先到落账后到拒</option>
            <option value="review">乙 · 草稿待裁定</option>
          </select>
        </label>
        <button class="primary" :disabled="busy" @click="runPair">投喂两段交错 ESC</button>
        <button class="ghost" :disabled="!lastPair || busy" @click="commitPair">两段逐笔升册</button>
        <button class="ghost" @click="refresh">刷新</button>
      </div>
      <p v-if="lastPair" class="muted">本轮 feed 左 #{{ lastPair.left }} / 右 #{{ lastPair.right }} · 路径 {{ lastPair.policy }}</p>

      <div v-if="status" class="faces">
        <div v-for="f in status.faces" :key="f.face" :class="['face-card', f.status]">
          <h4>{{ f.face }}</h4>
          <p class="mono">{{ f.status }}</p>
          <p class="muted">{{ f.detail }}</p>
        </div>
      </div>
      <p v-if="status" :class="['result-card', status.consistent ? 'ok' : 'bad']">
        同源一致：{{ status.consistent ? '是' : '否' }} · 正式行 {{ status.formal_rows }} · 同槽双胞胎 {{ status.twin_slots }} · 待裁定草稿 {{ status.pending_drafts }}
      </p>

      <div v-if="status && status.pending_drafts >= 2" class="inline-form">
        <button class="primary" @click="adjudicate('first')">裁定：先到入册</button>
        <button class="ghost" @click="adjudicate('second')">裁定：后到入册</button>
      </div>

      <div class="table-panel">
        <h3>槽位登记</h3>
        <table>
          <thead><tr><th>槽位</th><th>泊位</th><th>策略</th><th>状态</th><th>先到 feed</th><th>裁定</th></tr></thead>
          <tbody>
            <tr v-for="s in slots" :key="s.slot_key">
              <td class="mono">{{ s.slot_key }}</td>
              <td>{{ s.berth_code }}</td>
              <td>{{ s.policy }}</td>
              <td><span :class="['pill', s.state === 'review' ? 'warn' : 'ok']">{{ s.state }}</span></td>
              <td>{{ s.first_feed_id || '-' }}</td>
              <td>{{ s.decided_by || '-' }}</td>
            </tr>
            <tr v-if="!slots.length"><td colspan="6" class="muted">暂无槽位登记</td></tr>
          </tbody>
        </table>
      </div>
    </section>`,
  });

  window.CobsquayViews = {
    LoginView,
    FeedView,
    SandboxView,
    FormalView,
    RefuseView,
    LinePerfView,
    SlotGuardView,
  };
})();