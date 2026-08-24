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
  private motorReconocimientoVoz: any;

  // ============================================
  // ESTADO Y DATOS
  // ============================================
  public conectado = signal(false);
  public conectando = signal(false);
  public mensajes = signal<any[]>([]);
  public enVideollamada = signal(false);
  public transcripcionAcumulada: string = ''; // Guardará todo lo que se hable
  public esAdmin: boolean = false;

  public remitente: string = '';
  public nuevoMensaje: string = '';
  public expedienteId: string = 'EXP-001';
  public puertoBackend: string = '8083';

  // ============================================
  // LÓGICA DE CHAT (Mantenida intacta)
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
      if (respuesta.ok) this.mensajes.set(await respuesta.json());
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
  // VIDEOLLAMADA JITSI LOCAL + TRANSCRIPCIÓN
  // ============================================
  async iniciarVideollamada() {
    this.enVideollamada.set(true);

    try {
      // 1. Pedir autorización y configuración al Backend (Spring Boot)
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
          jwt: config.jwtToken, // Inyectamos seguridad del backend
          userInfo: { displayName: config.usuario },
          configOverwrite: {
            startWithAudioMuted: false,
            startWithVideoMuted: false,

            // ==========================================
            // RESTRICCIONES DE INTERFAZ (Frontend)
            // ==========================================
            // Oculta la estrella de moderador
            disableModeratorIndicator: !this.esAdmin,

            // Deshabilita silenciar a otros
            disableRemoteMute: !this.esAdmin,

            remoteVideoMenu: {
              // Deshabilita el botón de expulsar de la llamada
              disableKick: !this.esAdmin,
              disableGrantModerator: true,
            },

            participantsPane: {
              // Oculta las pestañas de control masivo
              hideModeratorSettingsTab: !this.esAdmin,
              hideMoreActionsButton: !this.esAdmin,
              hideMuteAllButton: !this.esAdmin,
            },
          },
        };

        this.jitsiApi = new JitsiMeetExternalAPI(config.dominio, options);
        this.iniciarTranscripcion();
        this.jitsiApi.addEventListeners({
          readyToClose: () => this.colgarVideollamada(),
        });

        // 3. Iniciar el motor de Transcripción
      }, 100);
    } catch (error) {
      console.error('❌ Error al autorizar videollamada:', error);
      this.enVideollamada.set(false);
    }
  }

  iniciarTranscripcion() {
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      console.warn('⚠️ Tu navegador no soporta transcripción nativa.');
      return;
    }

    this.motorReconocimientoVoz = new SpeechRecognition();
    this.motorReconocimientoVoz.lang = 'es-MX'; // Idioma español México
    this.motorReconocimientoVoz.continuous = true;
    this.motorReconocimientoVoz.interimResults = false;

    this.motorReconocimientoVoz.onresult = (event: any) => {
      const texto = event.results[event.results.length - 1][0].transcript;
      this.transcripcionAcumulada += `[${this.remitente}]: ${texto}\n`;
      console.log('📝 Texto capturado:', texto);
    };

    this.motorReconocimientoVoz.start();
  }

  async colgarVideollamada() {
    if (this.jitsiApi) {
      this.jitsiApi.dispose();
      this.jitsiApi = null;
    }

    // Detener transcripción y mandar a Java
    if (this.motorReconocimientoVoz) {
      this.motorReconocimientoVoz.stop();
      console.log('📤 Enviando transcripción a Spring Boot...');

      // Enviamos el texto al backend para que lo guarde como archivo adjunto
      try {
        await fetch(`http://localhost:8083/api/audiencias/${this.expedienteId}/transcripciones`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ texto: this.transcripcionAcumulada }),
        });
        console.log('✅ Transcripción guardada exitosamente.');
      } catch (error) {
        console.error('❌ Error enviando transcripción:', error);
      }
      // Aquí harías el fetch POST a tu backend para guardar this.transcripcionAcumulada
    }

    this.enVideollamada.set(false);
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
