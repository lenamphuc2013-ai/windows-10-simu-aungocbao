import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, Type, type FunctionDeclaration } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isProd = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT || 3000);

const cortanaTools: FunctionDeclaration[] = [
  {
    name: 'open_app',
    description: 'Open a built-in Windows 10 application or administrative console window.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        appId: {
          type: Type.STRING,
          description:
            'Must be one of: thispc, recyclebin, notepad, wordpad, office, word, excel, powerpoint, calculator, chrome, edge, msstore, mail, calendar, maps, weather, phonelink, xbox, gamebar, settings, controlpanel, tasksched, diskmgmt, dfrgui, regedit, secpol, devmgmt, eventvwr, services, msconfig, compmgmt, perfmon, resmon, msinfo32, mdsched, powershell, powershell_ise, defender, firewall, odbcad32, iscsicpl, dcomcnfg, cleanmgr, recoverydrive, rstrui, wfs, gpedit, dxdiag, winver, rundlg, snippingtool, snipsketch, voicerecorder, charmap, osk, cmd, taskmgr, mspaint, paint3d, movies, wmplayer, groove, camera, photos, clock, stickynotes'
        }
      },
      required: ['appId']
    }
  },
  {
    name: 'create_desktop_folder',
    description: 'Create a new folder directly on the Windows 10 Desktop.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: {
          type: Type.STRING,
          description: 'Name of the folder to create on Desktop.'
        }
      },
      required: ['name']
    }
  },
  {
    name: 'create_notepad_note',
    description: 'Create or update a text file and open it in Notepad.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        fileName: {
          type: Type.STRING,
          description: 'File name ending in .txt, e.g. Plan.txt'
        },
        content: {
          type: Type.STRING,
          description: 'Text content to write inside the Notepad document.'
        }
      },
      required: ['fileName', 'content']
    }
  },
  {
    name: 'create_sticky_note',
    description: 'Create a quick sticky note in Windows Sticky Notes.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        text: {
          type: Type.STRING,
          description: 'Content of the sticky note.'
        },
        color: {
          type: Type.STRING,
          description: 'Hex pastel color: #fef08a (yellow), #bbf7d0 (green), #bfdbfe (blue), or #fbcfe8 (pink).'
        }
      },
      required: ['text']
    }
  },
  {
    name: 'toggle_night_light',
    description: 'Turn Windows 10 Night Light display filter on or off.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        enabled: {
          type: Type.BOOLEAN,
          description: 'True to turn Night Light on, false to turn it off.'
        }
      },
      required: ['enabled']
    }
  },
  {
    name: 'change_wallpaper',
    description: 'Change the Windows 10 Desktop wallpaper.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        wallpaperId: {
          type: Type.STRING,
          description: 'One of: hero-blue, light-flow, alpine-dawn, dark-prism, ocean-gradient, emerald-aurora.'
        }
      },
      required: ['wallpaperId']
    }
  },
  {
    name: 'set_power_plan',
    description: 'Switch the Windows 10 Control Panel Power Plan.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        plan: {
          type: Type.STRING,
          description: 'One of: Balanced, High performance, Power saver.'
        }
      },
      required: ['plan']
    }
  },
  {
    name: 'system_power_action',
    description: 'Trigger Windows 10 power/recovery mode ONLY when explicitly requested by the user.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          description: 'One of: lock, winre, winpe, bsod.'
        }
      },
      required: ['action']
    }
  }
];

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build'
      }
    }
  });
}

function classifyApiError(err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  if (lower.includes('api_key_invalid') || lower.includes('permission_denied') || lower.includes('403') || lower.includes('401')) {
    return {
      status: 403,
      message: 'API key chưa hợp lệ hoặc thiếu quyền. Vui lòng kiểm tra GEMINI_API_KEY trong Settings > Secrets.'
    };
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return {
      status: 429,
      message: 'Đã chạm giới hạn lượt gọi API (429). Vui lòng thử lại sau ít phút hoặc kiểm tra quota trong Settings > Secrets.'
    };
  }
  return {
    status: 500,
    message: `Lỗi kết nối AI: ${msg}`
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.post('/api/cortana', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(500).json({
        error: 'Chưa cấu hình GEMINI_API_KEY trên máy chủ. Vui lòng thêm key trong phần Settings > Secrets.'
      });
      return;
    }

    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    if (!message) {
      res.status(400).json({ error: 'Nội dung tin nhắn không được để trống.' });
      return;
    }

    const rawHistory = Array.isArray(req.body?.history) ? req.body.history : [];
    const systemContext = req.body?.systemContext || {};

    const systemInstruction = [
      'Bạn là Cortana — trợ lý ảo thông minh được ghim trên thanh Taskbar của hệ điều hành giả lập Windows 10 Web OS.',
      'Hãy trả lời tự nhiên, súc tích, hữu ích, thân thiện bằng ngôn ngữ của người dùng (ưu tiên tiếng Việt nếu người dùng hỏi tiếng Việt).',
      'Bạn có thể trò chuyện tự do về mọi chủ đề (kiến thức, viết lách, lập trình, toán học, giải thích lỗi Windows, gợi ý lệnh CMD) VÀ có quyền thực thi trực tiếp các thao tác trên Windows 10 bằng các function tools được cung cấp.',
      'Khi người dùng yêu cầu mở app, viết nội dung vào Notepad, tạo ghi chú, tạo thư mục Desktop, đổi hình nền, bật/tắt Night Light hoặc chỉnh Power Plan, hãy gọi đúng function tool tương ứng.',
      `Trạng thái hiện tại của máy Windows 10: ${JSON.stringify(systemContext)}`
    ].join('\n');

    const contents = [
      ...rawHistory
        .slice(-10)
        .filter((h: { role?: string; text?: string }) => h && typeof h.text === 'string' && h.text.trim())
        .map((h: { role?: string; text?: string }) => ({
          role: h.role === 'user' ? 'user' : 'model',
          parts: [{ text: String(h.text) }]
        })),
      { role: 'user', parts: [{ text: message }] }
    ];

    try {
      const response1 = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents,
        config: {
          systemInstruction,
          tools: [{ functionDeclarations: cortanaTools }],
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW }
        }
      });

      const actions: Array<{ name: string; args: Record<string, unknown> }> = [];
      const calls = response1.functionCalls || [];

      if (calls.length > 0 && response1.candidates?.[0]?.content) {
        const functionResponses = calls.map(call => {
          const safeArgs = (call.args && typeof call.args === 'object' ? call.args : {}) as Record<string, unknown>;
          actions.push({ name: call.name || '', args: safeArgs });
          return {
            functionResponse: {
              id: call.id,
              name: call.name,
              response: { ok: true, executed: call.name, args: safeArgs }
            }
          };
        });

        const response2 = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: [
            ...contents,
            response1.candidates[0].content,
            { role: 'user', parts: functionResponses }
          ],
          config: {
            systemInstruction,
            tools: [{ functionDeclarations: cortanaTools }],
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW }
          }
        });

        res.json({
          reply: (response2.text || response1.text || 'Đã thực hiện yêu cầu trên Windows 10.').trim(),
          actions
        });
        return;
      }

      res.json({
        reply: (response1.text || 'Tôi đã xử lý xong nhưng chưa có nội dung phản hồi.').trim(),
        actions
      });
    } catch (err) {
      const mapped = classifyApiError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Windows 10 Web OS running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
