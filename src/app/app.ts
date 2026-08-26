import { Component, OnDestroy, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Client } from '@stomp/stompjs';

declare var JitsiMeetExternalAPI: any;

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './app.html',
})
export class App implements OnDestroy {
  private stompClient!: Client;
  private jitsiApi: any;

  // Variables para la grabación de audio
  private grabadoraAudio: any;
  private fragmentosAudio: any[] = [];
  private streamAudioLocal: MediaStream | null = null;

  // ============================================
  // ESTADO Y DATOS
  // ============================================
  public conectado = signal(false);
  public conectando = signal(false);
  public mensajes = signal<any[]>([]);
  public enVideollamada = signal(false);

  // Datos del formulario
  public remitente: string = '';
  public nuevoMensaje: string = '';
  public expedienteId: string = 'EXP-001';
  public puertoBackend: string = '8083';

  // Rol de administrador
  public esAdmin: boolean = false;

  // ============================================
  // LÓGICA DE CHAT
  // ============================================
  conectar() {
    if (!this.remitente) return;
    this.conectando.set(true);

    const websocketUrl = `ws://localhost:${this.puertoBackend}/ws-concilianet`;
    this.stompClient = new Client({ brokerURL: websocketUrl, reconnectDelay: 5000 });

    this.stompClient.onConnect = (frame) => {
      this.conectado.set(true);
      this.conectando.set(false);
      this.cargarHistorial();

      this.stompClient.subscribe(`/sala/${this.expedienteId}`, (mensajeRecibido) => {
        if (mensajeRecibido.body) {
          const nuevo = JSON.parse(mensajeRecibido.body);
          if (nuevo.esSistema) nuevo.mostrarTrans = false;
          this.mensajes.update((lista) => [...lista, nuevo]);
        }
      });
    };
    this.stompClient.activate();
  }

  async cargarHistorial() {
    try {
      const url = `http://localhost:${this.puertoBackend}/api/chat/historial/${this.expedienteId}`;
      const respuesta = await fetch(url);
      if (respuesta.ok) {
        const historial = await respuesta.json();
        historial.forEach((m: any) => {
          if (m.esSistema) m.mostrarTrans = false;
        });
        this.mensajes.set(historial);
      }
    } catch (error) {
      console.error('❌ Error al cargar historial:', error);
    }
  }

  enviarMensaje() {
    if (!this.nuevoMensaje || !this.remitente || !this.stompClient.connected) return;
    this.stompClient.publish({
      destination: `/app/chat/${this.expedienteId}`,
      body: JSON.stringify({ remitente: this.remitente, contenido: this.nuevoMensaje }),
    });
    this.nuevoMensaje = '';
  }

  // ============================================
  // VIDEOLLAMADA JITSI LOCAL + GRABACIÓN
  // ============================================
  async iniciarVideollamada() {
    this.enVideollamada.set(true);

    try {
      // 1. Pedir autorización al Backend enviando el rol (esAdmin)
      const urlConfig = `http://localhost:${this.puertoBackend}/api/audiencias/${this.expedienteId}/jitsi-config?remitente=${this.remitente}&esAdmin=${this.esAdmin}`;
      const respuesta = await fetch(urlConfig);

      if (!respuesta.ok) throw new Error('No autorizado');
      const config = await respuesta.json();

      // 2. Renderizar Jitsi Local
      setTimeout(() => {
        if (this.jitsiApi) this.jitsiApi.dispose();

        const options = {
          roomName: config.salaSegura,
          width: '100%',
          height: '100%',
          parentNode: document.querySelector('#jitsi-container'),
          jwt: config.jwtToken,
          userInfo: { displayName: config.usuario },
          configOverwrite: {
            startWithAudioMuted: false,
            startWithVideoMuted: false,
            prejoinPageEnabled: false,

            // RESTRICCIONES VISUALES
            disableModeratorIndicator: !this.esAdmin,
            disableRemoteMute: !this.esAdmin,
            remoteVideoMenu: {
              disableKick: !this.esAdmin,
              disableGrantModerator: true
            },
            participantsPane: {
              hideModeratorSettingsTab: !this.esAdmin,
              hideMoreActionsButton: !this.esAdmin,
              hideMuteAllButton: !this.esAdmin
            }
          },
        };

        this.jitsiApi = new JitsiMeetExternalAPI(config.dominio, options);

        // 3. Iniciar la grabación de audio
        this.iniciarGrabacionAudio();

        // 4. Escuchar eventos de Jitsi
        this.jitsiApi.addEventListeners({
          readyToClose: () => this.colgarVideollamada(),
          
          audioMuteStatusChanged: (evento: any) => {
            if (this.streamAudioLocal) {
              this.streamAudioLocal.getAudioTracks()[0].enabled = !evento.muted;
              console.log(evento.muted ? '🔇 Grabación interna pausada' : '🔊 Grabación interna reanudada');
            }
          }
        });

      }, 100);
    } catch (error) {
      console.error('❌ Error al autorizar videollamada:', error);
      this.enVideollamada.set(false);
    }
  }

  async iniciarGrabacionAudio() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ 
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        } 
      });
      
      this.streamAudioLocal = stream;
      this.grabadoraAudio = new MediaRecorder(stream);
      this.fragmentosAudio = [];

      this.grabadoraAudio.ondataavailable = (evento: any) => {
        if (evento.data.size > 0) this.fragmentosAudio.push(evento.data);
      };

      this.grabadoraAudio.start();
      console.log('🎙️ Grabación de audio iniciada (Con supresión de ruido)');
    } catch (error) {
      console.error('❌ Error al acceder al micrófono:', error);
    }
  }

  async colgarVideollamada() {
    if (this.jitsiApi) {
      this.jitsiApi.dispose();
      this.jitsiApi = null;
    }

    if (this.grabadoraAudio && this.grabadoraAudio.state !== 'inactive') {
      this.grabadoraAudio.onstop = async () => {
        console.log('🔄 Procesando y convirtiendo audio a formato WAV (PCM 16kHz)...');

        try {
          // 1. Obtener el archivo comprimido (WebM)
          const blobOriginal = new Blob(this.fragmentosAudio);
          const arrayBuffer = await blobOriginal.arrayBuffer();

          // 2. Decodificar y forzar a 16000 Hz
          const audioContext = new window.AudioContext({ sampleRate: 16000 });
          const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);

          // 3. Extraer el canal mono
          const pcmData = audioBuffer.getChannelData(0);

          // 4. Crear el archivo WAV verdadero
          const blobWav = this.crearArchivoWav(pcmData, 16000);

          // 5. Enviar a Spring Boot
          console.log('📤 Enviando archivo WAV puro a Spring Boot...');
          const formData = new FormData();
          formData.append('audio', blobWav, 'grabacion.wav');

          const respuesta = await fetch(`http://localhost:${this.puertoBackend}/api/audiencias/${this.expedienteId}/transcripciones/audio?remitente=${this.remitente}`, {
            method: 'POST',
            body: formData,
          });

          if (respuesta.ok) {
            console.log('✅ Audio enviado exitosamente.');
          } else {
            console.error('❌ Error en el servidor al transcribir:', respuesta.statusText);
          }
        } catch (error) {
          console.error('❌ Error en la conversión de audio:', error);
        }
      };
      
      this.grabadoraAudio.stop();
      
      // Apagar físicamente el micrófono del navegador
      if (this.streamAudioLocal) {
        this.streamAudioLocal.getTracks().forEach(track => track.stop());
        this.streamAudioLocal = null;
      }
    }

    this.enVideollamada.set(false);
  }

  // ============================================
  // CONVERTIDOR DE AUDIO (PCM WAV)
  // ============================================
  crearArchivoWav(pcmData: Float32Array, sampleRate: number): Blob {
    const wavBuffer = new ArrayBuffer(44 + pcmData.length * 2);
    const view = new DataView(wavBuffer);

    const writeString = (view: DataView, offset: number, string: string) => {
      for (let i = 0; i < string.length; i++) {
        view.setUint8(offset + i, string.charCodeAt(i));
      }
    };

    writeString(view, 0, 'RIFF');
    view.setUint32(4, 36 + pcmData.length * 2, true);
    writeString(view, 8, 'WAVE');
    writeString(view, 12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // Formato PCM
    view.setUint16(22, 1, true); // Canales Mono
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true); // Bits por muestra (16-bit)
    writeString(view, 36, 'data');
    view.setUint32(40, pcmData.length * 2, true);

    let offset = 44;
    for (let i = 0; i < pcmData.length; i++, offset += 2) {
      let s = Math.max(-1, Math.min(1, pcmData[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
    }

    return new Blob([wavBuffer], { type: 'audio/wav' });
  }

  desconectar() {
    this.colgarVideollamada();
    if (this.stompClient && this.stompClient.active) this.stompClient.deactivate();
    this.conectado.set(false);
    this.conectando.set(false);
  }

  ngOnDestroy() {
    this.desconectar();
  }
}